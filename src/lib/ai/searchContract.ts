import {
  CLARIFY_NEEDS,
  CONTEXT_PAGES,
  EMPLOYEE_FOCUS,
  INTENT_KINDS,
  PAGE_KEYS,
  SETTINGS_SECTIONS,
  UNSUPPORTED_TOPICS,
} from "../../../convex/model/search/intent";
import { MAX_SEARCH_TEXT } from "../../../convex/model/search/text";

/** Returns the cleaned value, or INVALID. */
const INVALID = Symbol("invalid");
type Check = (value: unknown) => unknown;

const is =
  (test: (value: unknown) => boolean): Check =>
  (value) =>
    test(value) ? value : INVALID;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const string = is((value) => typeof value === "string");
const boolean = is((value) => typeof value === "boolean");
const literal = (...values: readonly unknown[]): Check =>
  is((value) => values.includes(value));
const nullable =
  (check: Check): Check =>
  (value) =>
    value === null ? null : check(value);
const array =
  (check: Check): Check =>
  (value) => {
    if (!Array.isArray(value)) return INVALID;
    const items = value.map(check);
    return items.includes(INVALID) ? INVALID : items;
  };
const union =
  (...checks: readonly Check[]): Check =>
  (value) => {
    for (const check of checks) {
      const result = check(value);
      if (result !== INVALID) return result;
    }
    return INVALID;
  };
/**
 * Exactly the declared keys, each valid. Requests are strict (unknown keys are
 * refused); responses drop undeclared keys so additive backend fields never
 * break search or leak to the browser.
 */
const shapeOf =
  (strict: boolean) =>
  (shape: Readonly<Record<string, Check>>): Check =>
  (value) => {
    if (!record(value)) return INVALID;
    if (strict && Object.keys(value).some((key) => !Object.hasOwn(shape, key)))
      return INVALID;
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(shape)) {
      const result = check(Object.hasOwn(value, key) ? value[key] : undefined);
      if (result === INVALID) return INVALID;
      out[key] = result;
    }
    return out;
  };
const strictObject = shapeOf(true);
const object = shapeOf(false);

const date = is(
  (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value),
);
const contextReference = object({ ref: literal("CONTEXT") });

const searchRequest = strictObject({
  query: is(
    (value) =>
      typeof value === "string" &&
      value.length >= 1 &&
      value.length <= MAX_SEARCH_TEXT,
  ),
  context: strictObject({
    page: nullable(literal(...CONTEXT_PAGES)),
    employee: boolean,
    date: boolean,
    period: boolean,
  }),
});

const groundedIntent = object({
  kind: literal(...INTENT_KINDS),
  page: nullable(literal(...PAGE_KEYS)),
  settingsSection: nullable(literal(...SETTINGS_SECTIONS)),
  employeeFocus: nullable(literal(...EMPLOYEE_FOCUS)),
  employee: nullable(
    union(
      object({ ref: literal("CODE"), code: string, codes: array(string) }),
      object({ ref: literal("NAME"), name: string }),
      contextReference,
    ),
  ),
  date: nullable(
    union(
      object({ ref: literal("DATE"), date, inferredYear: boolean }),
      object({
        ref: literal("RANGE"),
        from: date,
        to: date,
        inferredYear: boolean,
      }),
      contextReference,
    ),
  ),
  period: nullable(contextReference),
  dateProblem: nullable(
    literal("AMBIGUOUS", "INVALID", "UNSUPPORTED", "CONFLICT", "NO_CLOCK"),
  ),
  version: union(
    object({ kind: literal("NONE") }),
    object({
      kind: literal("ONE"),
      version: is((value) => Number.isInteger(value) && (value as number) >= 1),
    }),
    object({ kind: literal("INVALID") }),
  ),
  queryCodes: array(string),
  dropped: array(literal("CODE", "NAME", "DATE", "CONTEXT")),
  clarify: nullable(literal(...CLARIFY_NEEDS)),
  unsupportedTopic: nullable(literal(...UNSUPPORTED_TOPICS)),
});

const searchResponse = object({
  ok: literal(true),
  requestId: string,
  value: union(
    object({
      ok: literal(true),
      today: nullable(date),
      intent: groundedIntent,
    }),
    object({
      ok: literal(false),
      code: literal(
        "AI_UNAVAILABLE",
        "AI_TIMEOUT",
        "AI_UNREADABLE",
        "QUERY_INVALID",
      ),
    }),
    object({
      ok: literal(false),
      code: literal("RATE_LIMITED"),
      retryAfterMs: is(
        (value) =>
          typeof value === "number" && Number.isFinite(value) && value >= 0,
      ),
    }),
  ),
});

const searchDenied = object({
  ok: literal(false),
  requestId: string,
  denial: object({
    kind: literal("AUTHORIZATION_DENIED"),
    code: literal("AUTHORIZATION_DENIED"),
    requestId: string,
    message: string,
  }),
});

const parse = <T>(check: Check, value: unknown): T | undefined => {
  const result = check(value);
  return result === INVALID ? undefined : (result as T);
};

export const parseSearchRequest = <T>(value: unknown) =>
  parse<T>(searchRequest, value);
export const parseSearchResponse = <T>(value: unknown) =>
  parse<T>(searchResponse, value);
export const parseSearchDenied = <T>(value: unknown) =>
  parse<T>(searchDenied, value);

export type SearchHttpError = {
  readonly code: "DENIED" | "QUERY_INVALID" | "FAILED";
};
