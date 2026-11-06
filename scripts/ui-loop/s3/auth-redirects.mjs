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

function comparePersistentQuery(initial, returned) {
  const originalEntries = [...initial.searchParams];
  const returnedEntries = [...returned.searchParams].filter(
    ([key]) => !transientKeys.includes(key),
  );
  const originalMap = new Map(originalEntries);
  const returnedMap = new Map(returnedEntries);
  const originalDuplicate = originalMap.size !== originalEntries.length;
  const returnedDuplicate = returnedMap.size !== returnedEntries.length;
  const transientDuplicate = transientKeys.some(
    (key) => returned.searchParams.getAll(key).length > 1,
  );
  const missingKey = [...originalMap.keys()].some(
    (key) => !returnedMap.has(key),
  );
  const addedKey = [...returnedMap.keys()].some((key) => !originalMap.has(key));
  const valueMismatch = [...originalMap].some(
    ([key, value]) => returnedMap.has(key) && returnedMap.get(key) !== value,
  );
  return {
    decodedEqual:
      !originalDuplicate &&
      !returnedDuplicate &&
      !transientDuplicate &&
      !missingKey &&
      !addedKey &&
      !valueMismatch,
    originalDuplicate,
    returnedDuplicate,
    transientDuplicate,
    missingKey,
    addedKey,
    valueMismatch,
  };
}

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
    transientKeys.some((key) => initial.searchParams.has(key)) ||
    new Set(initial.searchParams.keys()).size !==
      [...initial.searchParams.keys()].length
  )
    return false;
  const sameOriginal = (url) => {
    if (url.origin !== app.origin || url.pathname !== initial.pathname)
      return false;
    // Decode once; preserve every unique persistent key and its exact value.
    return comparePersistentQuery(initial, url).decodedEqual;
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
    options.diagnostic?.(
      describeAuthRedirect(current, target.href, request.url, options, {
        hop: hops + 1,
        status: response.status(),
        allowed: true,
        reason:
          target.origin === options.auth.origin
            ? "exact-test-handshake"
            : new URL(current).origin === options.auth.origin
              ? "preserved-app-query"
              : "transient-handshake-removed",
      }),
    );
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
  const queryComparison =
    target && initial ? comparePersistentQuery(initial, target) : null;
  const sameQueryValues = queryComparison?.decodedEqual === true;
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
    else if (
      originClass(target) === "app" &&
      (queryComparison.originalDuplicate ||
        queryComparison.returnedDuplicate ||
        queryComparison.transientDuplicate)
    )
      reason = "original-query-duplicate";
    else if (originClass(target) === "app" && !sameQueryValues)
      reason = "original-query-mismatch";
    else reason = "unapproved-transition";
  }
  return {
    kind: details.allowed ? "auth-redirect-allowed" : "auth-redirect-rejection",
    reason,
    hop: details.hop,
    status: details.status,
    source: endpoint(source),
    target: endpoint(target),
    sameOriginalPath: samePath,
    sameOriginalQueryBytes: sameQuery,
    sameOriginalQueryValues: sameQueryValues,
    queryOriginalDuplicate: queryComparison?.originalDuplicate ?? false,
    queryReturnedDuplicate: queryComparison?.returnedDuplicate ?? false,
    queryTransientDuplicate: queryComparison?.transientDuplicate ?? false,
    queryMissingKey: queryComparison?.missingKey ?? false,
    queryAddedKey: queryComparison?.addedKey ?? false,
    queryValueMismatch: queryComparison?.valueMismatch ?? false,
    targetReturnMatchesSource,
    sourceReturnMatchesOriginal,
  };
}
