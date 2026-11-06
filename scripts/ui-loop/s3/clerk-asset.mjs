// Exact public resource observed anonymously; separate from auth handshakes.
// Evidence: loop-1/anonymous-asset-1793974569262.json. A new version needs review.
export const CLERK_SCRIPT = Object.freeze({
  requested: "/npm/@clerk/clerk-js@6/dist/clerk.browser.js",
  resolved: "/npm/@clerk/clerk-js@6.41.0/dist/clerk.browser.js",
  version: "6.41.0",
});
// UI entry point proved by anonymous-asset-1793976153866.json.
export const CLERK_UI_SCRIPT = Object.freeze({
  requested: "/npm/@clerk/ui@1/dist/ui.browser.js",
  resolved: "/npm/@clerk/ui@1.42.0/dist/ui.browser.js",
  version: "1.42.0",
});
const entryPoints = Object.freeze([CLERK_SCRIPT, CLERK_UI_SCRIPT]);
const testOrigin = (origin) =>
  /^https:\/\/[a-z0-9.-]+\.clerk\.accounts\.dev$/.test(origin);
const exactUrl = (url, origin, path) =>
  testOrigin(origin) && url === origin + path;

export function isClerkAssetRequest(request, auth) {
  return entryPoints.some((asset) =>
    exactUrl(request.url, auth.origin, asset.requested),
  );
}

// Full exact static path matching prevents unknown segments from being exposed.
export function clerkAssetDiagnosticPath(url, auth) {
  for (const path of entryPoints.flatMap((asset) => [
    asset.requested,
    asset.resolved,
  ]))
    if (exactUrl(url, auth.origin, path)) return path;
  return null;
}

export async function resolveClerkAsset(response, request, options) {
  const fail = (reason) => {
    options.diagnostic?.({ kind: "clerk-asset-rejection", reason });
    throw Error("Public script resolution refused");
  };
  const asset = entryPoints.find((entry) =>
    exactUrl(request.url, options.auth.origin, entry.requested),
  );
  if (!asset) fail("unexpected-source");
  if (request.method !== "GET" || request.resourceType !== "script")
    fail("not-get-script");
  if (response.status() !== 307) fail("unexpected-redirect-status");
  let target;
  try {
    const location = response.headers().location;
    if (!location) fail("missing-location");
    target = new URL(location, request.url);
    // Do not normalize credential/fragment/query-bearing references into scope.
    if (/[?#\\]/.test(location)) fail("noncanonical-location");
  } catch {
    fail("invalid-location");
  }
  if (!exactUrl(target.href, options.auth.origin, asset.resolved))
    fail("unexpected-resolved-resource");
  await response.body();
  const delivery = options.accounting.authStart("/public-clerk-script-read");
  let resolved;
  let responded = false;
  try {
    // Native fetch has no cookie jar. No browser or original request headers.
    // One GET only, no automatic redirects or retries, no auth credentials.
    resolved = await options.fetch(target.href, {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      headers: { accept: "application/javascript" },
      signal: AbortSignal.timeout(30_000),
    });
    const body = Buffer.from(await resolved.arrayBuffer());
    options.accounting.authRespond(delivery, resolved.status);
    responded = true;
    if (resolved.status !== 200 || resolved.headers.has("location"))
      fail("resolved-status-not-final");
    const contentType = resolved.headers.get("content-type") ?? "";
    if (
      !/^application\/javascript(?:\s*;\s*charset=utf-8)?$/i.test(contentType)
    )
      fail("resolved-type-not-script");
    options.diagnostic?.({
      kind: "clerk-asset-allowed",
      reason: "pinned-public-script-resolution",
      hop: 1,
      status: resolved.status,
      version: asset.version,
      sourcePath: asset.requested,
      targetPath: asset.resolved,
    });
    // Do not forward Set-Cookie or arbitrary response headers into the browser.
    return { status: 200, contentType, body };
  } catch (error) {
    if (!responded)
      options.accounting.uncertain("Public script read response unconfirmed");
    throw error;
  }
}
