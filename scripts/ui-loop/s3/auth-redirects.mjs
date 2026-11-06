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
    const reject = (reason, location) => {
      options.diagnostic?.(
        describeAuthRedirect(current, location, request.url, options, {
          hop: hops + 1,
          status: response.status(),
          reason,
        }),
      );
      throw Error("Auth redirect refused");
    };
    if (
      request.method !== "GET" ||
      !redirectStatuses.includes(response.status()) ||
      hops >= 6
    )
      reject(
        request.method !== "GET"
          ? "method-not-get"
          : hops >= 6
            ? "hop-limit"
            : "redirect-status-not-permitted",
      );
    const location = response.headers().location;
    if (!location) reject("missing-location");
    let target;
    try {
      target = new URL(location, current);
    } catch {
      reject("malformed-location");
    }
    if (!permitsAuthRedirect(current, target.href, request.url, options))
      reject(undefined, target.href);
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

// Diagnostics do not participate in the allow/deny decision above.
export function describeAuthRedirect(
  from,
  to,
  original,
  { base, auth },
  details,
) {
  const parse = (value, relative) => {
    try {
      return value ? new URL(value, relative) : null;
    } catch {
      return null;
    }
  };
  const initial = parse(original);
  const source = parse(from);
  const target = parse(to, from);
  const appOrigin = parse(base)?.origin;
  const keys = [
    ...handshakeKeys,
    ...transientKeys,
    "__clerk_ticket",
    "__clerk_status",
    "__clerk_redirect_count",
    "__clerk_synced",
    "__clerk_sync_status",
    "__session",
    "_method",
    "__method",
  ];
  const segments = [
    "",
    "th",
    "en",
    "sign-in",
    "finished-goods",
    "v1",
    "client",
    "handshake",
    "dev_browser",
    "sign_ins",
    "sessions",
    "tokens",
    "convex",
    "touch",
    "api",
  ];
  const originClass = (url) =>
    !url
      ? "invalid"
      : url.origin === appOrigin
        ? "app"
        : url.origin === auth.origin
          ? "auth"
          : "other";
  const endpoint = (url) => ({
    origin: originClass(url),
    pathname: url
      ? url.pathname
          .split("/")
          .map((part) => (segments.includes(part) ? part : "[redacted]"))
          .join("/")
      : null,
    queryKeys: url
      ? [
          ...new Set(
            [...url.searchParams.keys()].map((key) =>
              keys.includes(key) ? key : "[redacted]",
            ),
          ),
        ].sort()
      : [],
  });
  const retained = (url) => {
    try {
      return url?.search
        .slice(1)
        .split("&")
        .filter(
          (part) =>
            !transientKeys.includes(
              decodeURIComponent(part.split("=")[0].replaceAll("+", " ")),
            ),
        )
        .join("&");
    } catch {
      return null;
    }
  };
  const samePath = Boolean(
    target &&
    initial &&
    target.origin === appOrigin &&
    target.pathname === initial.pathname,
  );
  const sameQuery = Boolean(
    target && initial && retained(target) === initial.search.slice(1),
  );
  const sameQueryValues = Boolean(
    target &&
    initial &&
    JSON.stringify(
      [...target.searchParams].filter(([key]) => !transientKeys.includes(key)),
    ) === JSON.stringify([...initial.searchParams]),
  );
  const targetReturnMatchesSource = Boolean(
    target && source && target.searchParams.get("redirect_url") === source.href,
  );
  const sourceReturnMatchesOriginal = Boolean(
    source &&
    initial &&
    source.searchParams.get("redirect_url") === initial.href,
  );
  let reason = details.reason;
  if (!reason) {
    if (!target || !source || !initial) reason = "malformed-location";
    else if (target.username || target.password || target.hash)
      reason = "credential-or-fragment";
    else if (
      target.searchParams.has("_method") ||
      target.searchParams.has("__method")
    )
      reason = "method-override";
    else if (originClass(target) === "other")
      reason = "target-origin-not-permitted";
    else if (
      originClass(target) === "auth" &&
      target.pathname !== "/v1/client/handshake"
    )
      reason = "target-auth-endpoint-not-handshake";
    else if (
      originClass(target) === "auth" &&
      [...target.searchParams.keys()].some(
        (key) => !handshakeKeys.includes(key),
      )
    )
      reason = "target-handshake-query-key-not-permitted";
    else if (
      originClass(target) === "auth" &&
      [...target.searchParams.keys()].some(
        (key) => target.searchParams.getAll(key).length > 1,
      )
    )
      reason = "target-handshake-query-duplicate";
    else if (
      originClass(target) === "auth" &&
      target.searchParams.get("format") !== "nonce"
    )
      reason = "target-handshake-format-not-nonce";
    else if (originClass(target) === "auth" && !targetReturnMatchesSource)
      reason = "target-handshake-return-mismatch";
    else if (originClass(target) === "app" && !samePath)
      reason = "original-path-mismatch";
    else if (originClass(target) === "app" && !sameQuery)
      reason = "original-query-mismatch";
    else reason = "unapproved-transition";
  }
  return {
    kind: "auth-redirect-rejection",
    reason,
    hop: details.hop,
    status: details.status,
    source: endpoint(source),
    target: endpoint(target),
    sameOriginalPath: samePath,
    sameOriginalQueryBytes: sameQuery,
    sameOriginalQueryValues: sameQueryValues,
    targetReturnMatchesSource,
    sourceReturnMatchesOriginal,
  };
}
