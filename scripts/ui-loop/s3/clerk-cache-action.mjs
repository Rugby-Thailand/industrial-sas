// One recorded-build Clerk cache-cookie action. Never print manifest contents.
import { readFileSync } from "node:fs";
import { sha256 } from "./recorded-build.mjs";
const root = "output/ui-loop/s3/loop-4/app-build";
const manifestHash =
  "472175decb5f9986195ab64b75ff422839dd5e63dae51c486731b871784281ea";
const chunkHash =
  "c31d6621706f6d795e4acc476936d41ff509a98e9e3b2eb57ec55c13bdf498f2";
const idHash =
  "9d645bf4aa9550e793eb26139e11ca5e26b7a99b99b7e0d7e3975b97f272528c";
const compiledBody =
  "async function f(){(await (0,e.UL)()).delete(`__clerk_invalidate_cache_cookie_${Date.now()}`)}";
export function loadReviewedCacheAction() {
  const raw = readFileSync(`${root}/server/server-reference-manifest.json`);
  const chunk = readFileSync(`${root}/server/chunks/2318.js`);
  if (
    readFileSync(`${root}/BUILD_ID`, "utf8").trim() !==
      "eKaor6g7NhR25Qf0Le3gS" ||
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
