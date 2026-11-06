// Required TEST Clerk document handshake only; never follow arbitrary redirects.
const transientKeys = [
  "__clerk_handshake_nonce",
  "__clerk_handshake",
  "__clerk_db_jwt",
];
const handshakeKeys = [
  "redirect_url",
  "__clerk_api_version",
  "suffixed_cookies",
  "__clerk_hs_reason",
  "format",
];
const redirectStatuses = [301, 302, 303, 307, 308];

export function permitsAuthRedirect(from, to, original, { base, auth }) {
  try {
    return permits(from, to, original, { base, auth });
  } catch {
    return false;
  }
}

function permits(from, to, original, { base, auth }) {
  const app = new URL(base);
  const initial = new URL(original);
  const source = new URL(from);
  const target = new URL(to, source);
  const clean = (url) =>
    !url.username &&
    !url.password &&
    !url.hash &&
    !url.searchParams.has("_method") &&
    !url.searchParams.has("__method");
  if (
    ![initial, source, target].every(clean) ||
    initial.origin !== app.origin ||
    /^\/api(?:\/|$)/i.test(
      decodeURIComponent(initial.pathname)
        .replaceAll("\\", "/")
        .replace(/\/+/g, "/"),
    ) ||
    transientKeys.some((key) => initial.searchParams.has(key))
  )
    return false;
  const sameOriginal = (url) => {
    if (url.origin !== app.origin || url.pathname !== initial.pathname)
      return false;
    for (const key of transientKeys) {
      if (url.searchParams.getAll(key).length > 1) return false;
    }
    // Preserve the original query byte-for-byte, including order and duplicates.
    const retained = url.search
      .slice(1)
      .split("&")
      .filter(
        (field) =>
          !transientKeys.includes(
            decodeURIComponent(field.split("=")[0].replaceAll("+", " ")),
          ),
      )
      .join("&");
    return retained === initial.search.slice(1);
  };
  const isHandshake = (url) =>
    url.origin === auth.origin &&
    /^https:\/\/[a-z0-9.-]+\.clerk\.accounts\.dev$/.test(auth.origin) &&
    url.pathname === "/v1/client/handshake" &&
    [...url.searchParams.keys()].every(
      (key) =>
        handshakeKeys.includes(key) &&
        url.searchParams.getAll(key).length === 1,
    ) &&
    url.searchParams.get("format") === "nonce";
  if (sameOriginal(source) && isHandshake(target))
    return target.searchParams.get("redirect_url") === source.href;
  if (isHandshake(source) && sameOriginal(target)) {
    const returnTo = source.searchParams.get("redirect_url");
    return Boolean(returnTo) && sameOriginal(new URL(returnTo));
  }
  // Clerk resolves a nonce on the app and removes only handshake parameters.
  return (
    sameOriginal(source) &&
    sameOriginal(target) &&
    transientKeys.some((key) => source.searchParams.has(key)) &&
    transientKeys.every((key) => !target.searchParams.has(key))
  );
}

export async function resolveAuthRedirects(response, request, options) {
  let current = request.url;
  for (
    let hops = 0;
    response.status() >= 300 && response.status() < 400;
    hops++
  ) {
    if (
      request.method !== "GET" ||
      !redirectStatuses.includes(response.status()) ||
      hops >= 6
    )
      throw Error("HTTP redirect refused");
    const location = response.headers().location;
    if (!location) throw Error("HTTP redirect location missing");
    const target = new URL(location, current);
    if (!permitsAuthRedirect(current, target.href, request.url, options))
      throw Error("Unapproved auth redirect");
    await response.body();
    // The context request client applies its cookie jar. Do not forward the
    // originating request's Cookie/Authorization/Host headers across origins.
    const delivery = options.accounting.authStart("/auth-handshake-read");
    try {
      response = await options.fetch(target.href, {
        method: "GET",
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
          "sec-fetch-mode": "navigate",
        },
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 30000,
      });
      await response.body();
      options.accounting.authRespond(delivery, response.status());
    } catch {
      options.accounting.uncertain("Auth handshake read response unconfirmed");
      throw Error("Auth handshake read failed");
    }
    current = target.href;
  }
  return response;
}
