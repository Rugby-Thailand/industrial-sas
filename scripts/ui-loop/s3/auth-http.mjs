import { SESSION_TOUCH_INTENTS } from "./auth-capabilities.mjs";
// Exact TEST SDK6.41.0 HTTP write schemas. Environment touch is an AUTH WRITE.
const keys = (params, allowed) =>
  [...params.keys()].every((key) => allowed.includes(key));
const unique = (params) =>
  new Set(params.keys()).size === [...params.keys()].length;
const formType = (headers) =>
  Object.entries(headers)
    .find(([key]) => key.toLowerCase() === "content-type")?.[1]
    ?.toLowerCase() === "application/x-www-form-urlencoded";
export function boundDevBrowserValue(cookies, names, base) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):3173$/.test(base ?? ""))
    return undefined;
  const host = new URL(base).hostname;
  if (
    !Array.isArray(names) ||
    names.length !== 2 ||
    !/^__clerk_db_jwt_[A-Za-z0-9_-]{8}$/.test(names[0]) ||
    names[1] !== "__clerk_db_jwt"
  )
    return undefined;
  for (const name of names) {
    const matches = cookies.filter(
      (cookie) =>
        cookie.name === name &&
        cookie.path === "/" &&
        cookie.domain?.replace(/^\./, "") === host,
    );
    if (matches.length > 1) return undefined;
    if (matches.length === 1) {
      const value = matches[0].value;
      return typeof value === "string" &&
        value.length > 0 &&
        value.length <= 4096
        ? value
        : undefined;
    }
  }
  return undefined;
}
export function authHttpPermission(
  { url, method, body, headers = {} },
  { auth },
) {
  const target = new URL(url);
  if (
    method !== "POST" ||
    target.origin !== auth.origin ||
    !/^https:\/\/[a-z0-9.-]+\.clerk\.accounts\.dev$/.test(auth.origin) ||
    target.username ||
    target.password ||
    target.hash ||
    !formType(headers)
  )
    return "deny";
  if (
    Object.keys(headers).some((key) =>
      ["x-http-method-override", "x-method-override", "x-http-method"].includes(
        key.toLowerCase(),
      ),
    )
  )
    return "deny";
  const query = target.searchParams;
  const form = new URLSearchParams(body ?? "");
  if (
    !unique(query) ||
    !unique(form) ||
    form.has("_method") ||
    form.has("__method")
  )
    return "deny";
  if (
    query.get("__clerk_api_version") !== "2026-08-20" ||
    query.get("_clerk_js_version") !== "6.41.0"
  )
    return "deny";
  // The pinned development SDK adds this from its own suffixed/legacy cookie.
  // It is permitted only when it exactly matches this request's context jar.
  if (
    query.has("__clerk_db_jwt") &&
    (typeof auth.devBrowserValue !== "string" ||
      !auth.devBrowserValue ||
      query.get("__clerk_db_jwt") !== auth.devBrowserValue)
  )
    return "deny";
  const queryKeys = [
    "__clerk_api_version",
    "_clerk_js_version",
    "__clerk_db_jwt",
  ];
  if (target.pathname === "/v1/environment") {
    return auth.documentTouch?.available() === true &&
      keys(query, [...queryKeys, "_method"]) &&
      query.get("_method") === "PATCH" &&
      (body === undefined || body === null || body === "")
      ? "environment-touch"
      : "deny";
  }
  // Pinned SDK #V: sessionMinter + skipCache pairs these exact values only
  // on the non-template endpoint. Require the existing owned-token proof below.
  const refresh = Boolean(
    auth.sessionId &&
    auth.durableSessionId === auth.sessionId &&
    target.pathname === `/v1/client/sessions/${auth.sessionId}/tokens` &&
    form.get("force_origin") === "true" &&
    query.get("debug") === "skip_cache" &&
    form.has("token"),
  );
  if (!keys(query, refresh ? [...queryKeys, "debug"] : queryKeys))
    return "deny";
  if (target.pathname === "/v1/client/sign_ins") {
    if (
      auth.signInUsed ||
      typeof auth.ticket !== "string" ||
      !auth.ticket ||
      form.get("strategy") !== "ticket" ||
      form.get("ticket") !== auth.ticket ||
      !keys(form, ["strategy", "ticket", "locale", "timezone"])
    )
      return "deny";
    const metadata = auth.browserMetadata;
    if (
      form.has("locale") &&
      (!metadata?.bound ||
        typeof metadata.locale !== "string" ||
        !metadata.locale ||
        metadata.locale.length > 128 ||
        form.get("locale") !== metadata.locale)
    )
      return "deny";
    if (
      form.has("timezone") &&
      (!metadata?.bound ||
        typeof metadata.timezone !== "string" ||
        !metadata.timezone ||
        metadata.timezone.length > 128 ||
        form.get("timezone") !== metadata.timezone)
    )
      return "deny";
    return "sign-in";
  }
  if (
    target.pathname === "/v1/client" &&
    !auth.sessionId &&
    [...form].length === 0
  )
    return "auth";
  const prefix = `/v1/client/sessions/${auth.sessionId}`;
  if (auth.sessionId && target.pathname === prefix + "/tokens/convex")
    return auth.documentView?.available() === true &&
      (body === undefined || body === null || body === "")
      ? "auth"
      : "deny";
  if (auth.sessionId && target.pathname === prefix + "/tokens") {
    const state = form.get("tab_state");
    return auth.documentView?.available() === true &&
      form.get("organization_id") === auth.orgId &&
      keys(form, [
        "organization_id",
        "tab_state",
        "token",
        ...(refresh ? ["force_origin"] : []),
      ]) &&
      (!form.has("token") ||
        (auth.durableSessionId === auth.sessionId &&
          auth.documentView.matchesOwnedToken?.(
            form.get("token"),
            auth.sessionId,
            auth.orgId,
          ) === true)) &&
      (!form.has("tab_state") ||
        (["focused", "visible", "hidden"].includes(state) &&
          state === auth.documentView.tabState))
      ? "auth"
      : "deny";
  }
  if (
    auth.sessionId &&
    target.pathname === prefix + "/touch" &&
    auth.durableSessionId === auth.sessionId &&
    keys(form, ["active_organization_id", "intent"]) &&
    form.get("active_organization_id") === auth.orgId &&
    (!form.has("intent") ||
      SESSION_TOUCH_INTENTS.includes(form.get("intent"))) &&
    auth.documentView?.available() === true &&
    auth.documentView.matchesOwnedTouch?.(
      auth.sessionId,
      auth.orgId,
      form.get("intent") ?? undefined,
    ) === true
  )
    return "session-touch";
  return "deny";
}
