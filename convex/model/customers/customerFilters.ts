import { normalizeCustomerName } from "./customers";

/** A tag name is short enough to sit in a table cell. */
export const MAX_CUSTOMER_TAG_NAME_LENGTH = 30;
/** One organization's tag list stays small enough to pick from. */
export const MAX_CUSTOMER_TAGS = 50;
export const MAX_TAGS_PER_CUSTOMER = 10;
/** Tag colours are the seven user-picked category tokens (`cat-1…7`). */
export const CUSTOMER_TAG_COLOURS = 7;
export const MAX_FILTER_CONDITIONS = 8;
export const MAX_FILTER_TAG_ID_LENGTH = 64;
export const MAX_FILTER_PROVINCE_LENGTH = 200;

export const CUSTOMER_PRESENCE_FIELDS = [
  "contact",
  "phone",
  "address",
  "taxId",
  "notes",
] as const;

export type CustomerPresenceField = (typeof CUSTOMER_PRESENCE_FIELDS)[number];

export type CustomerFilterCondition =
  | {
      readonly field: "tags";
      readonly op: "any" | "all" | "none";
      readonly tagIds: readonly string[];
    }
  | {
      readonly field: "province";
      readonly op: "contains" | "empty";
      readonly text?: string | undefined;
    }
  | {
      readonly field: CustomerPresenceField;
      readonly op: "set" | "empty";
    };

export interface CustomerFilters {
  readonly match: "all" | "any";
  readonly conditions: readonly CustomerFilterCondition[];
}

/** The stored fields a filter reads. */
export interface FilterableCustomer {
  readonly tagIds?: readonly string[] | undefined;
  readonly taxId?: string | undefined;
  readonly notes?: string | undefined;
  readonly contact?:
    | {
        readonly name?: string | undefined;
        readonly phone?: string | undefined;
        readonly email?: string | undefined;
      }
    | undefined;
  readonly deliveryAddress?:
    | {
        readonly line?: string | undefined;
        readonly subdistrict?: string | undefined;
        readonly district?: string | undefined;
        readonly province?: string | undefined;
        readonly postcode?: string | undefined;
      }
    | undefined;
}

export function normalizeCustomerTagName(raw: string) {
  const name = raw.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (name.length === 0) return { ok: false as const, code: "TAG_NAME_EMPTY" };
  if (name.length > MAX_CUSTOMER_TAG_NAME_LENGTH)
    return { ok: false as const, code: "TAG_NAME_TOO_LONG" };
  return {
    ok: true as const,
    name,
    normalizedName: normalizeCustomerName(name),
  };
}

/** A condition the person has not finished (no tags, no text) is left out. */
export function activeConditions(filters: CustomerFilters | undefined) {
  return (filters?.conditions ?? []).filter(
    (condition) =>
      (condition.field !== "tags" || condition.tagIds.length > 0) &&
      (condition.field !== "province" ||
        condition.op === "empty" ||
        normalizeCustomerName(condition.text ?? "") !== ""),
  );
}

/** Whether filters can be answered: bounded, and tax ID only for managers. */
export function filtersRefusal(
  filters: CustomerFilters | undefined,
  canSeeTaxId: boolean,
): string | null {
  if (!filters) return null;
  if (filters.conditions.length > MAX_FILTER_CONDITIONS)
    return "TOO_MANY_CONDITIONS";
  for (const condition of filters.conditions) {
    if (condition.field === "taxId" && !canSeeTaxId) return "FILTER_DENIED";
    if (
      condition.field === "tags" &&
      (condition.tagIds.length > MAX_CUSTOMER_TAGS ||
        condition.tagIds.some((id) => id.length > MAX_FILTER_TAG_ID_LENGTH))
    )
      return "TOO_MANY_TAGS";
    if (
      condition.field === "province" &&
      (condition.text?.length ?? 0) > MAX_FILTER_PROVINCE_LENGTH
    )
      return "FILTER_TEXT_TOO_LONG";
  }
  return null;
}

const filled = (value: string | undefined) => (value?.trim() ?? "") !== "";

function present(row: FilterableCustomer, field: CustomerPresenceField) {
  switch (field) {
    case "contact":
      return (
        filled(row.contact?.name) ||
        filled(row.contact?.phone) ||
        filled(row.contact?.email)
      );
    case "phone":
      return filled(row.contact?.phone);
    case "address": {
      const a = row.deliveryAddress;
      return (
        filled(a?.line) ||
        filled(a?.subdistrict) ||
        filled(a?.district) ||
        filled(a?.postcode)
      );
    }
    case "taxId":
      return filled(row.taxId);
    case "notes":
      return filled(row.notes);
  }
}

type CompiledCondition =
  | {
      readonly field: "tags";
      readonly op: "any" | "all" | "none";
      readonly tagIds: readonly string[];
    }
  | {
      readonly field: "province";
      readonly op: "contains";
      readonly needle: string;
    }
  | { readonly field: "province"; readonly op: "empty" }
  | { readonly field: CustomerPresenceField; readonly op: "set" | "empty" };

function compileCondition(
  condition: CustomerFilterCondition,
): CompiledCondition {
  if (condition.field === "province" && condition.op === "contains")
    return {
      field: "province",
      op: "contains",
      needle: normalizeCustomerName(condition.text ?? ""),
    };
  if (condition.field === "province") return { field: "province", op: "empty" };
  return condition;
}

function conditionMatches(
  row: FilterableCustomer,
  condition: CompiledCondition,
) {
  if (condition.field === "tags") {
    const tags = new Set(row.tagIds ?? []);
    if (condition.op === "any")
      return condition.tagIds.some((id) => tags.has(id));
    if (condition.op === "all")
      return condition.tagIds.every((id) => tags.has(id));
    return !condition.tagIds.some((id) => tags.has(id));
  }
  if (condition.field === "province") {
    const province = normalizeCustomerName(row.deliveryAddress?.province ?? "");
    return condition.op === "empty"
      ? province === ""
      : province.includes(condition.needle);
  }
  const has = present(row, condition.field);
  return condition.op === "set" ? has : !has;
}

/**
 * Compiles active conditions once per query scan so per-row checks avoid
 * re-filtering conditions and re-normalizing province search text.
 */
export function compileCustomerFilters(
  filters: CustomerFilters | undefined,
): (row: FilterableCustomer) => boolean {
  const conditions = activeConditions(filters).map(compileCondition);
  if (conditions.length === 0) return () => true;
  const matchAny = filters?.match === "any";
  return (row) =>
    matchAny
      ? conditions.some((condition) => conditionMatches(row, condition))
      : conditions.every((condition) => conditionMatches(row, condition));
}

/** Customers matching every (or any) finished condition; none means all match. */
export function customerMatchesFilters(
  row: FilterableCustomer,
  filters: CustomerFilters | undefined,
): boolean {
  return compileCustomerFilters(filters)(row);
}
