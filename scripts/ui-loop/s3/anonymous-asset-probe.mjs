// Ticket-free metadata only. No browser, env loading, cookies or auth headers.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { stage3AppBase } from "./recorded-build.mjs";
const require = createRequire(import.meta.url);
const sourcePath = "node_modules/@clerk/shared/dist/loadClerkJsScript.js";
const { clerkJSScriptUrl, clerkUIScriptUrl } = require(
  "../../../" + sourcePath,
);
const asset = process.argv[2] ?? "clerk-js";
if (!["clerk-js", "ui"].includes(asset))
  throw Error("Expected exact SDK entry point");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const get = (url) =>
  fetch(url, {
    method: "GET",
    redirect: "manual",
    credentials: "omit",
    headers: { accept: "*/*" },
    signal: AbortSignal.timeout(30_000),
  }); // Native fetch has no cookie jar or retry implementation.
try {
  const htmlResponse = await get(`${stage3AppBase()}/en/sign-in`);
  if (htmlResponse.status !== 200) throw Error("HTML status");
  const html = await htmlResponse.text();
  const key = html.match(/data-clerk-publishable-key="(pk_test_[^"]+)"/)?.[1];
  if (!key) throw Error("Expected TEST key in HTML");
  const expected = (asset === "ui" ? clerkUIScriptUrl : clerkJSScriptUrl)({
    publishableKey: key,
  });
  const tags = html.match(/<(?:script|link)\b[^>]*>/g) ?? [];
  const matches = tags.filter((tag) =>
    [...tag.matchAll(/(?:src|href)="([^"]+)"/g)].some(
      (match) => match[1].replaceAll("&amp;", "&") === expected,
    ),
  );
  if (matches.length !== 1)
    throw Error("Expected one SDK-derived HTML entry point");
  const initial = new URL(expected);
  const expectedPath =
    asset === "ui"
      ? "/npm/@clerk/ui@1/dist/ui.browser.js"
      : "/npm/@clerk/clerk-js@6/dist/clerk.browser.js";
  if (
    !/^https:\/\/[a-z0-9.-]+\.clerk\.accounts\.dev$/.test(initial.origin) ||
    initial.search ||
    initial.hash ||
    initial.username ||
    initial.password ||
    initial.pathname !== expectedPath
  )
    throw Error("Expected TEST script");
  const first = await get(initial.href);
  const next = new URL(first.headers.get("location") ?? "", initial);
  const clean = !next.username && !next.password && !next.search && !next.hash;
  const sameOrigin = next.origin === initial.origin;
  const match = next.pathname.match(
    asset === "ui"
      ? /^\/npm\/@clerk\/ui@(1\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))\/dist\/ui\.browser\.js$/
      : /^\/npm\/@clerk\/clerk-js@(6\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))\/dist\/clerk\.browser\.js$/,
  );
  const report = {
    timestamp: new Date().toISOString(),
    asset,
    sourcePath,
    sourceSha256: hash(readFileSync(sourcePath)),
    scriptSha256: hash(readFileSync(import.meta.filename)),
    htmlStatus: htmlResponse.status,
    sdkBuilderMatchesHtml: true,
    configuredTestOrigin: true,
    sourcePathname: initial.pathname,
    status: first.status,
    contentType: first.headers.get("content-type"),
    sameOrigin,
    clean,
    targetPathname: clean && sameOrigin && match ? next.pathname : "[redacted]",
    cookieHeaderSent: false,
    authorizationHeaderSent: false,
    redirects: "manual",
    retries: 0,
  };
  await first.arrayBuffer();
  if (
    [301, 302, 303, 307, 308].includes(first.status) &&
    clean &&
    sameOrigin &&
    match
  ) {
    const resolved = await get(next.href);
    report.resolved = {
      status: resolved.status,
      contentType: resolved.headers.get("content-type"),
      redirected: resolved.headers.has("location"),
      version: match[1],
    };
    // Consume response without storing or exposing JavaScript or headers.
    report.resolved.bodySha256 = hash(
      Buffer.from(await resolved.arrayBuffer()),
    );
  }
  const file = `output/ui-loop/s3/loop-1/anonymous-asset-${Date.now()}.json`;
  writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ file, ...report }));
} catch {
  console.error(
    "Anonymous exact-asset metadata probe failed; no raw URL/error exposed",
  );
  process.exitCode = 1;
}
