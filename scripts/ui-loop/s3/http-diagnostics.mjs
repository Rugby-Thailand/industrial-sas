import { clerkAppQueryKeys } from "./document-diagnostics.mjs";
// Secret-free refused-request shape only. Never participates in permission decisions.
const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const overrideHeaders = [
  "x-http-method-override",
  "x-method-override",
  "x-http-method",
];
const knownKeys = [
  ...clerkAppQueryKeys,
  "token",
  "force_origin",
  "debug",
  "expired_token",
  "intent",
  "strategy",
  "ticket",
  "locale",
  "timezone",
  "tab_state",
  "organization_id",
  "active_organization_id",
  "_method",
  "__method",
  "__clerk_api_version",
  "_clerk_js_version",
  "__clerk_db_jwt",
  "_clerk_session_id",
  "_clerk_retry_attempt",
  "rotating_token_nonce",
  "__domain",
];
const enumMethod = (value) => (methods.includes(value) ? value : "OTHER");
const duplicates = (params) =>
  new Set(params.keys()).size !== [...params.keys()].length;
const safeKeys = (params) =>
  [
    ...new Set(
      [...params.keys()].map((key) =>
        knownKeys.includes(key) ? key : "[redacted]",
      ),
    ),
  ].sort();
export function describeRefusedHttp({ url, body, headers = {} }, { auth }) {
  const headerEntries = Object.entries(headers).map(([key, value]) => [
    key.toLowerCase(),
    value,
  ]);
  const rawType =
    headerEntries.find(([key]) => key === "content-type")?.[1] ?? "";
  const mime = rawType.split(";", 1)[0].trim().toLowerCase();
  const contentType = [
    "application/x-www-form-urlencoded",
    "application/json",
    "multipart/form-data",
    "text/plain",
  ].includes(mime)
    ? mime
    : mime
      ? "[other]"
      : "[absent]";
  const query = new URL(url).searchParams;
  const form =
    contentType === "application/x-www-form-urlencoded"
      ? new URLSearchParams(body ?? "")
      : new URLSearchParams();
  const overrides = [];
  for (const [key, value] of headerEntries)
    if (overrideHeaders.includes(key))
      overrides.push({ location: "header", key, method: enumMethod(value) });
  for (const [location, params] of [
    ["query", query],
    ["body", form],
  ])
    for (const key of ["_method", "__method"])
      for (const value of params.getAll(key))
        overrides.push({ location, key, method: enumMethod(value) });
  const orgValues = [
    ...form.getAll("organization_id"),
    ...form.getAll("active_organization_id"),
  ];
  return {
    contentType,
    intent: !form.has("intent")
      ? null
      : form.getAll("intent").length === 1 &&
          ["select_org", "select_session", "focus"].includes(form.get("intent"))
        ? form.get("intent")
        : "[unapproved]",
    bodyParsedAsForm: contentType === "application/x-www-form-urlencoded",
    bodyFieldKeys: safeKeys(form),
    queryFieldKeys: safeKeys(query),
    bodyDuplicateKeys: duplicates(form),
    queryDuplicateKeys: duplicates(query),
    methodOverrides: overrides,
    headerOverrideDuplicate: overrideHeaders.some(
      (key) => headerEntries.filter(([k]) => k === key).length > 1,
    ),
    exactTicketMatches:
      typeof auth.ticket === "string" &&
      form.getAll("ticket").length === 1 &&
      form.get("ticket") === auth.ticket,
    expectedStrategy:
      form.getAll("strategy").length === 1 && form.get("strategy") === "ticket",
    knownOrgPresent: orgValues.length > 0,
    knownOrgMatches:
      typeof auth.orgId === "string" &&
      orgValues.length > 0 &&
      orgValues.every((value) => value === auth.orgId) &&
      form.getAll("organization_id").length <= 1 &&
      form.getAll("active_organization_id").length <= 1,
  };
}
