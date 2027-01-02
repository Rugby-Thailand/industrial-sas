// Reviewed observability dimensions (BD-13). Only keys listed here leave the
// application, and each key has its own value rule. Redaction is therefore an
// allowlist, not a syntactic guess: a name, email, customer, product code,
// ticket image, token or free-text value is dropped unless a reviewed key
// with a matching rule exists. Add a key only together with a test showing
// which values it keeps and why they are not personal or business content.

export type DimensionValue = string | number | boolean;

const MAX_DIMENSION_LENGTH = 64;

/** Placeholder for a dynamic or unrecognised route segment. */
export const ROUTE_PLACEHOLDER = "[id]";

const MAX_ROUTE_SEGMENTS = 8;

/**
 * Static route segment vocabulary of `src/app`. Dynamic segments, catch-all
 * paths and anything unknown become {@link ROUTE_PLACEHOLDER}, so record IDs,
 * floor numbers or a typed URL never reach a sink. A dedicated test keeps this
 * list aligned with the route tree; a forgotten new static segment only makes
 * the route less specific, never less private.
 */
export const STATIC_ROUTE_SEGMENTS: ReadonlySet<string> = new Set([
  "en",
  "th",
  "about",
  "privacy",
  "terms",
  "sign-in",
  "setup",
  "dashboard",
  "ai-usage",
  "access",
  "staff-line",
  "my-line",
  "link",
  "hr",
  "today",
  "team",
  "time",
  "profile",
  "employees",
  "periods",
  "settings",
  "steps",
  "finished-goods",
  "batches",
  "new",
  "products",
  "packing",
  "pack",
  "load",
  "driver",
  "floor",
  "store",
  "machine",
  "plan",
  "signs",
  "sticker",
  "places",
  "print",
  "scan",
  "records",
  "master-data",
  "storage-layouts",
  "storage-map",
  "jobs",
  "evening",
  "fetch",
  "arrive",
  "sheets",
  "trucks",
  "locations",
  "customers",
  "signs",
  "purchasing",
  "sales",
  "quotation",
  "quotations",
  "orders",
  "line",
  "edit",
  "floors",
  "problems",
  "review",
  "approvals",
  "holidays",
  "requests",
  "customize",
  "leave",
  "announcements",
  "notifications",
  "payslips",
  "payroll",
  "salaries",
  "manage",
  "import",
  "shifts",
  "roster",
  "sw.js",
]);

type DimensionRule = (value: unknown) => DimensionValue | undefined;

export const MAX_CONNECTION_RETRIES = 100;
export const MAX_CONNECTION_DURATION_SEC = 86_400;
export const MAX_CONNECTION_EPISODES = 10;

const oneOf =
  (...allowed: readonly string[]): DimensionRule =>
  (value) =>
    typeof value === "string" && allowed.includes(value) ? value : undefined;

const booleanValue: DimensionRule = (value) =>
  typeof value === "boolean" ? value : undefined;

const boundedInt =
  (min: number, max: number): DimensionRule =>
  (value) =>
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
      ? value
      : undefined;

const finiteNumber: DimensionRule = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Route template such as `en.master-data.storage-layouts.[id].floors`. */
export function normalizeRoute(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // Dots normally separate template segments. Only the exact static route
  // and its normalized form may keep this filename, never arbitrary suffixes.
  if (value === "/sw.js" || value === "sw.js") return "sw.js";
  const segments = value
    .split(/[./]/)
    .filter((segment) => segment.length > 0)
    .slice(0, MAX_ROUTE_SEGMENTS)
    .map((segment) =>
      STATIC_ROUTE_SEGMENTS.has(segment) ? segment : ROUTE_PLACEHOLDER,
    );
  let route = "";
  for (const segment of segments) {
    const next = route ? `${route}.${segment}` : segment;
    if (next.length > MAX_DIMENSION_LENGTH) break;
    route = next;
  }
  return route || "root";
}

/**
 * Next's server error digest: an unsigned 32-bit string hash (never a leading
 * zero, so never a Thai phone number), optionally with Next's own error code.
 */
const NEXT_ERROR_DIGEST = /^[1-9]\d{0,9}(?:@E\d{1,5})?$/;
/** The app's own six characters, from an alphabet without 0/O or 1/I/L. */
const GENERATED_REFERENCE = /^[2-9A-HJKMNP-Z]{6}$/;
export const GENERATED_REFERENCE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * A failure reference a member can quote: Next's digest of a server error, or
 * an opaque ID the error boundary generated. Neither shape can carry a name,
 * a code typed by a person, or a record ID.
 */
export function isFailureReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (NEXT_ERROR_DIGEST.test(value) || GENERATED_REFERENCE.test(value))
  );
}

const OBSERVABILITY_DIMENSIONS: Readonly<Record<string, DimensionRule>> =
  Object.freeze({
    // Error boundaries (`applicationError.ts`).
    boundary: oneOf("locale", "global"),
    reference: (value) => (isFailureReference(value) ? value : undefined),
    // Web vitals (`webVitals.ts`). The per-page-load metric `id` is excluded.
    metric: oneOf("TTFB", "FCP", "LCP", "FID", "CLS", "INP"),
    value: finiteNumber,
    delta: finiteNumber,
    rating: oneOf("good", "needs-improvement", "poor"),
    navigationType: oneOf(
      "navigate",
      "reload",
      "prerender",
      "back-forward",
      "back_forward",
      "back-forward-cache",
      "restore",
    ),
    // Connection stall diagnostics (`connectionDiagnostics.ts`). Closed enums,
    // booleans and tightly bounded integers cannot carry identifiers, phone
    // numbers, timestamps, free text or business content.
    phase: oneOf("first", "dropped"),
    outcome: oneOf("ongoing", "recovered"),
    foreground: booleanValue,
    backgrounded: booleanValue,
    offline: booleanValue,
    writesPending: booleanValue,
    retries: boundedInt(0, MAX_CONNECTION_RETRIES),
    durationSec: boundedInt(0, MAX_CONNECTION_DURATION_SEC),
    episodes: boundedInt(1, MAX_CONNECTION_EPISODES),
    // Workspace query failures (`WorkspaceAccessBoundary`) and the shell's
    // page failure boundary.
    route: normalizeRoute,
    // Warehouse references are deliberately omitted: a lexical shape cannot
    // establish that an arbitrary value is an opaque ID rather than content.
  });

export const OBSERVABILITY_DIMENSION_KEYS: readonly string[] = Object.freeze(
  Object.keys(OBSERVABILITY_DIMENSIONS),
);

/** Keep only allowlisted keys whose values satisfy that key's rule. */
export function redactDimensions(
  dimensions: Readonly<Record<string, unknown>>,
): Readonly<Record<string, DimensionValue>> {
  const safe: Record<string, DimensionValue> = {};
  if (dimensions === null || typeof dimensions !== "object") {
    return Object.freeze(safe);
  }
  for (const key of OBSERVABILITY_DIMENSION_KEYS) {
    if (!Object.hasOwn(dimensions, key)) continue;
    const value = OBSERVABILITY_DIMENSIONS[key]!(dimensions[key]);
    if (value !== undefined) safe[key] = value;
  }
  return Object.freeze(safe);
}
