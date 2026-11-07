// One recorded-build Clerk cache-cookie action. Never print manifest contents.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
const root = "output/ui-loop/s3/loop-5/app-build";
const manifestHash =
  "8e0a63187e19d89f0a8f0f5cd974e915fd84a46118ebd4bd528b45224320799c";
const chunkHash =
  "16f9a33def946bcc141eafcbbe0d9612d2df7a5ba2bede2cc75b207cd97f28c0";
const idHash =
  "d23f37a7d3b80a8c1d56e6fa450772477bd6b6d697306379b990011d0092b640";
const compiledBody =
  "async function f(){(await (0,e.UL)()).delete(`__clerk_invalidate_cache_cookie_${Date.now()}`)}";
export function loadReviewedCacheAction() {
  const raw = readFileSync(`${root}/server/server-reference-manifest.json`);
  const chunk = readFileSync(`${root}/server/chunks/2318.js`);
  if (
    readFileSync(`${root}/BUILD_ID`, "utf8").trim() !==
      "Y25a37TZriCUpCaMx-gY0" ||
    sha256(raw) !== manifestHash ||
    sha256(chunk) !== chunkHash
  )
    throw Error("Reviewed Clerk action build changed");
  const entries = Object.entries(JSON.parse(raw).node).filter(
    ([, value]) => value.exportedName === "invalidateCacheAction",
  );
  if (entries.length !== 1) throw Error("Reviewed Clerk action ambiguous");
  const [id, action] = entries[0];
  if (
    sha256(id) !== idHash ||
    !action.filename.endsWith(
      "/node_modules/@clerk/nextjs/dist/esm/app-router/server-actions.js",
    ) ||
    Object.keys(action.workers).length !== 57 ||
    !chunk.toString().includes(compiledBody) ||
    !chunk.toString().includes(`(0,d.A)(f,"${id}",null)`)
  )
    throw Error("Reviewed Clerk action binding changed");
  return Object.freeze({
    matches: (candidate) => candidate === id,
    proof: Object.freeze({
      manifestHash,
      chunkHash,
      idHash,
      bodyHash: sha256(compiledBody),
      exportedName: "invalidateCacheAction",
    }),
  });
}
const header = (headers, name) => {
  const matches = Object.entries(headers).filter(
    ([key]) => key.toLowerCase() === name,
  );
  return matches.length === 1 ? matches[0][1] : undefined;
};
export function cacheActionShape({ url, body, headers = {} }, { auth }) {
  return {
    actionIdMatchesReviewedBuild:
      auth.cacheAction?.matches?.(header(headers, "next-action")) === true,
    emptyArgsMatch: body === "[]",
    queryMatchesOwnedDocument: auth.documentView?.matchesUrl?.(url) === true,
  };
}
export function cacheActionPermission(request, { base, auth }) {
  const { url, method, body, headers = {} } = request;
  const target = new URL(url);
  const shape = cacheActionShape(request, { auth });
  if (
    method !== "POST" ||
    target.origin !== base ||
    target.pathname !== "/th/sign-in" ||
    target.username ||
    target.password ||
    target.hash ||
    auth.cacheUsed ||
    !auth.sessionId ||
    !auth.documentView?.available() ||
    !auth.documentView?.signIn?.() ||
    !shape.actionIdMatchesReviewedBuild ||
    !shape.emptyArgsMatch ||
    (!shape.queryMatchesOwnedDocument &&
      !auth.documentView?.matchesInitialTicketRemoval?.(url, auth.ticket)) ||
    header(headers, "accept") !== "text/x-component" ||
    !["text/plain", "text/plain;charset=utf-8"].includes(
      header(headers, "content-type")?.toLowerCase(),
    ) ||
    header(headers, "origin") !== base ||
    Object.keys(headers).some((key) =>
      ["x-http-method-override", "x-method-override", "x-http-method"].includes(
        key.toLowerCase(),
      ),
    ) ||
    target.searchParams.has("_method") ||
    target.searchParams.has("__method") ||
    new Set(target.searchParams.keys()).size !==
      [...target.searchParams.keys()].length
  )
    return "deny";
  const nextUrl = header(headers, "next-url");
  if (
    nextUrl !== undefined &&
    ![target.pathname, target.pathname + target.search].includes(nextUrl)
  )
    return "deny";
  // Required Next RSC router tree is syntactically bounded and must begin at
  // the root. It is not itself authority to call any action or another route.
  const tree = header(headers, "next-router-state-tree");
  if (typeof tree !== "string" || tree.length > 32768) return "deny";
  try {
    const value = JSON.parse(decodeURIComponent(tree));
    if (
      !Array.isArray(value) ||
      value[0] !== "" ||
      typeof value[1] !== "object" ||
      Array.isArray(value[1]) ||
      !value[1]
    )
      return "deny";
  } catch {
    return "deny";
  }
  if (body !== "[]") return "deny";
  return "auth-cache-write";
}
