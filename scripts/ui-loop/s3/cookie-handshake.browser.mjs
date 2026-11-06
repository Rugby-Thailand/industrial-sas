// Offline transport regression: fake cookies and a disposable loopback server.
// No environment loading, Clerk, application server, backend, or real auth.
// Run under /tmp/industrial-ui-heavy.py as one bounded browser phase.
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const cases = [
  {
    name: "native-ip-secure",
    host: "127.0.0.1",
    mode: "native",
    secure: true,
    expected: 200,
  },
  {
    name: "request-ip-secure",
    host: "127.0.0.1",
    mode: "request",
    secure: true,
    expected: 307,
  },
  {
    name: "native-localhost-secure",
    host: "localhost",
    mode: "native",
    secure: true,
    expected: 200,
  },
  {
    name: "request-localhost-secure",
    host: "localhost",
    mode: "request",
    secure: true,
    expected: 200,
  },
  {
    name: "request-ip-not-secure",
    host: "127.0.0.1",
    mode: "request",
    secure: false,
    expected: 200,
  },
  {
    name: "request-wrong-domain",
    host: "localhost",
    mode: "request",
    secure: true,
    domain: "127.0.0.1",
    expected: 307,
  },
  {
    name: "request-wrong-path",
    host: "localhost",
    mode: "request",
    secure: true,
    cookiePath: "/different",
    expected: 307,
  },
  {
    name: "route-reuse-stale-cookie",
    host: "localhost",
    mode: "route-reuse",
    secure: true,
    expected: 307,
  },
];
const results = [];
async function closeWithDeadline(promise) {
  let timer;
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Disposable browser close deadline exceeded")),
          5000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const cookieNames = (header = "") =>
  header
    .split(";")
    .map((part) => part.trim().split("=")[0])
    .filter(Boolean)
    .sort();
let active;
let port;
const server = createServer((request, response) => {
  if (!active || request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  const url = new URL(request.url, `http://${request.headers.host}`);
  const received = cookieNames(request.headers.cookie);
  active.requests.push({
    host: url.hostname,
    path: url.pathname,
    handshakeParameter: url.searchParams.has("fake_handshake"),
    cookieNames: received,
    hasCookieHeader: request.headers.cookie !== undefined,
    originHeaderPresent: request.headers.origin !== undefined,
    secFetchDestDocument: request.headers["sec-fetch-dest"] === "document",
  });
  const app = `http://${active.host}:${port}`;
  const otherHost = active.host === "localhost" ? "127.0.0.1" : "localhost";
  const other = `http://${otherHost}:${port}`;
  if (url.pathname === "/handshake") {
    response
      .writeHead(307, {
        location: `${app}/sign-in?fake_handshake=fake`,
        "set-cookie": "fake_auth=fake; Path=/; HttpOnly; SameSite=Lax",
      })
      .end();
  } else if (
    url.pathname === "/sign-in" &&
    url.searchParams.has("fake_handshake")
  ) {
    const cookie = `fake_dev=fake; Path=${active.cookiePath ?? "/"}; HttpOnly; SameSite=Lax${active.secure ? "; Secure" : ""}${active.domain ? `; Domain=${active.domain}` : ""}`;
    response
      .writeHead(307, { location: `${app}/sign-in`, "set-cookie": cookie })
      .end();
  } else if (url.pathname === "/sign-in") {
    if (received.includes("fake_dev"))
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          "<!doctype html><title>Fake handshake complete</title><h1>Complete</h1>",
        );
    else response.writeHead(307, { location: `${other}/handshake` }).end();
  } else response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, resolve));
port = server.address().port;
const browser = await chromium.launch();
try {
  for (const spec of cases) {
    active = { ...spec, requests: [], jars: [], hops: [], blockedExternal: 0 };
    const context = await browser.newContext({ serviceWorkers: "block" });
    const base = `http://${spec.host}:${port}`;
    await context.addCookies([{ name: "fake_seed", value: "fake", url: base }]);
    const scope = async (target) => {
      const host = new URL(target).hostname;
      return (await context.cookies()).map((cookie) => ({
        name: cookie.name,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        domainMatchesTarget: cookie.domain === host,
        domainIsLocalhost: cookie.domain === "localhost",
        domainIsLoopbackIp: cookie.domain === "127.0.0.1",
        rootPath: cookie.path === "/",
        scopePathMatches: new URL(target).pathname.startsWith(cookie.path),
      }));
    };
    let status;
    try {
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (
          !["127.0.0.1", "localhost"].includes(url.hostname) ||
          url.port !== String(port) ||
          route.request().method() !== "GET"
        ) {
          active.blockedExternal++;
          await route.abort();
          return;
        }
        if (spec.mode === "native") {
          await route.continue();
          return;
        }
        let response = await route.fetch({
          maxRedirects: 0,
          maxRetries: 0,
          timeout: 3000,
        });
        active.jars.push({
          after: "initial-route-fetch",
          cookies: await scope(base + "/sign-in"),
        });
        let current = url.href;
        for (
          let hop = 1;
          response.status() >= 300 && response.status() < 400 && hop <= 6;
          hop++
        ) {
          const next = new URL(response.headers().location, current);
          assert.ok(
            ["127.0.0.1", "localhost"].includes(next.hostname) &&
              next.port === String(port),
          );
          const options = {
            method: "GET",
            maxRedirects: 0,
            maxRetries: 0,
            timeout: 3000,
          };
          response =
            spec.mode === "route-reuse"
              ? await route.fetch({ ...options, url: next.href })
              : await context.request.fetch(next.href, {
                  ...options,
                  headers: {
                    accept: "text/html",
                    "sec-fetch-dest": "document",
                    "sec-fetch-mode": "navigate",
                  },
                });
          active.hops.push({
            hop,
            host: next.hostname,
            path: next.pathname,
            status: response.status(),
          });
          active.jars.push({
            after: `hop-${hop}`,
            cookies: await scope(base + "/sign-in"),
          });
          current = next.href;
        }
        status = response.status();
        // Never emit a redirect to the browser after our bounded manual phase.
        if (status === 307)
          await route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><title>Fake bounded cycle</title>",
          });
        else await route.fulfill({ response });
      });
      const page = await context.newPage();
      const navigation = await page.goto(base + "/sign-in", { timeout: 10000 });
      if (spec.mode === "native") status = navigation.status();
      active.finalCookies = await scope(base + "/sign-in");
      // Same BrowserContext cookie jar, direct request client, same-path GET.
      const request = await context.request.get(base + "/sign-in", {
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 3000,
      });
      active.directRequestStatus = request.status();
      active.status = status;
      active.passed = status === spec.expected && active.blockedExternal === 0;
      assert.equal(active.passed, true, spec.name);
    } catch (error) {
      active.passed = false;
      active.failureType = error.name;
    } finally {
      await closeWithDeadline(context.close());
      results.push(active);
    }
  }
} finally {
  try {
    await closeWithDeadline(browser.close());
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
const report = {
  createdAt: new Date().toISOString(),
  playwrightVersion: "1.62.1",
  noAuthOrBackend: true,
  cookieValues: "fake only; deliberately omitted",
  results,
};
const path = `output/ui-loop/s3/loop-1/cookie-handshake-${Date.now()}.json`;
writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
console.log(
  JSON.stringify({
    path,
    cases: results.map(
      ({ name, status, expected, directRequestStatus, passed }) => ({
        name,
        status,
        expected,
        directRequestStatus,
        passed,
      }),
    ),
  }),
);
if (results.some((result) => !result.passed)) process.exitCode = 1;
