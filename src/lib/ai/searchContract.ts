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

type Check = (value: unknown) => boolean;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const string: Check = (value) => typeof value === "string";
const boolean: Check = (value) => typeof value === "boolean";
const literal =
  (...values: readonly unknown[]): Check =>
  (value) =>
    values.includes(value);
const nullable =
  (check: Check): Check =>
  (value) =>
    value === null || check(value);
const array =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
const union =
  (...checks: readonly Check[]): Check =>
  (value) =>
    checks.some((check) => check(value));
/** Exactly these keys, each valid: unknown keys are refused, never passed on. */
const object =
  (shape: Readonly<Record<string, Check>>): Check =>
  (value) =>
    record(value) &&
    Object.keys(value).every((key) => key in shape) &&
    Object.entries(shape).every(([key, check]) => check(value[key]));

const date: Check = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const contextReference = object({ ref: literal("CONTEXT") });

const searchRequest = object({
  query: (value) =>
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= MAX_SEARCH_TEXT,
  context: object({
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
      version: (value) => Number.isInteger(value) && (value as number) >= 1,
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
      retryAfterMs: (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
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

export const isSearchRequest = searchRequest;
export const isSearchResponse = searchResponse;
export const isSearchDenied = searchDenied;

export type SearchHttpError = {
  readonly code: "DENIED" | "QUERY_INVALID" | "FAILED";
};
