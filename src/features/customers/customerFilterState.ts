import type { Id } from "../../../convex/_generated/dataModel";
import {
  CUSTOMER_PRESENCE_FIELDS,
  MAX_CUSTOMER_TAGS,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_PROVINCE_LENGTH,
  MAX_FILTER_TAG_ID_LENGTH,
  type CustomerPresenceField,
} from "../../../convex/model/customers/customerFilters";

export type FilterField = "tags" | "province" | CustomerPresenceField;

const FILTER_FIELDS: readonly FilterField[] = [
  "tags",
  "province",
  ...CUSTOMER_PRESENCE_FIELDS,
];

export const FILTER_OPS: Record<FilterField, readonly string[]> = {
  tags: ["any", "all", "none"],
  province: ["contains", "empty"],
  contact: ["set", "empty"],
  phone: ["set", "empty"],
  address: ["set", "empty"],
  taxId: ["set", "empty"],
  notes: ["set", "empty"],
};

export type FilterCondition =
  | {
      readonly field: "tags";
      readonly op: "any" | "all" | "none";
      readonly tagIds: readonly Id<"customerTags">[];
    }
  | {
      readonly field: "province";
      readonly op: "contains" | "empty";
      readonly text: string;
    }
  | { readonly field: CustomerPresenceField; readonly op: "set" | "empty" };

export interface CustomerFilterState {
  readonly match: "all" | "any";
  readonly conditions: readonly FilterCondition[];
}

export const NO_FILTERS: CustomerFilterState = { match: "all", conditions: [] };
export const MAX_CONDITIONS = MAX_FILTER_CONDITIONS;

export function visibleFilterFields(
  canManage: boolean,
): readonly FilterField[] {
  return canManage
    ? FILTER_FIELDS
    : FILTER_FIELDS.filter((field) => field !== "taxId");
}

export function isFilterField(value: string): value is FilterField {
  return (FILTER_FIELDS as readonly string[]).includes(value);
}

export function newCondition(field: FilterField): FilterCondition {
  if (field === "tags") return { field, op: "any", tagIds: [] };
  if (field === "province") return { field, op: "contains", text: "" };
  return { field, op: "set" };
}

export function changeConditionOp(
  condition: FilterCondition,
  op: string,
): FilterCondition {
  if (condition.field === "tags")
    return op === "any" || op === "all" || op === "none"
      ? { ...condition, op }
      : condition;
  if (condition.field === "province")
    return op === "contains" || op === "empty"
      ? { ...condition, op }
      : condition;
  return op === "set" || op === "empty" ? { ...condition, op } : condition;
}

/** Add a clicked tag to the current filter state without exceeding condition limits. */
export function appendTagFilter(
  current: CustomerFilterState,
  tagId: Id<"customerTags">,
): CustomerFilterState {
  const at = current.conditions.findIndex(
    (condition) => condition.field === "tags" && condition.op !== "none",
  );
  const existing = at >= 0 ? current.conditions[at] : undefined;
  if (existing?.field === "tags") {
    if (existing.tagIds.includes(tagId)) return current;
    if (existing.tagIds.length >= MAX_CUSTOMER_TAGS) return current;
    return {
      ...current,
      conditions: current.conditions.map((condition, index) =>
        index === at && condition.field === "tags"
          ? { ...condition, op: "all", tagIds: [...condition.tagIds, tagId] }
          : condition,
      ),
    };
  }
  if (current.conditions.length >= MAX_CONDITIONS) return current;
  return {
    ...current,
    conditions: [
      ...current.conditions,
      { field: "tags", op: "any", tagIds: [tagId] },
    ],
  };
}

/** A condition with nothing chosen yet does not filter. */
export function isReady(condition: FilterCondition) {
  if (condition.field === "tags") return condition.tagIds.length > 0;
  if (condition.field === "province")
    return condition.op === "empty" || condition.text.trim() !== "";
  return true;
}

function isPresenceField(value: unknown): value is CustomerPresenceField {
  return (
    typeof value === "string" &&
    (CUSTOMER_PRESENCE_FIELDS as readonly string[]).includes(value)
  );
}

function readCondition(value: unknown): FilterCondition | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const c = value as Record<string, unknown>;
  if (
    c.field === "tags" &&
    (c.op === "any" || c.op === "all" || c.op === "none") &&
    Array.isArray(c.tagIds) &&
    c.tagIds.length <= MAX_CUSTOMER_TAGS &&
    c.tagIds.every(
      (id) => typeof id === "string" && id.length <= MAX_FILTER_TAG_ID_LENGTH,
    )
  )
    return {
      field: "tags",
      op: c.op,
      tagIds: c.tagIds as Id<"customerTags">[],
    };
  if (
    c.field === "province" &&
    (c.op === "contains" || c.op === "empty") &&
    typeof c.text === "string" &&
    c.text.length <= MAX_FILTER_PROVINCE_LENGTH
  )
    return { field: "province", op: c.op, text: c.text };
  if (isPresenceField(c.field) && (c.op === "set" || c.op === "empty"))
    return { field: c.field, op: c.op };
  return null;
}

/** Filters from a URL or a remembered state; anything malformed means no filters. */
export function readFilters(value: unknown): CustomerFilterState {
  if (value === undefined) return NO_FILTERS;
  if (!value || typeof value !== "object" || Array.isArray(value))
    return NO_FILTERS;
  const f = value as Record<string, unknown>;
  if (
    (f.match !== "all" && f.match !== "any") ||
    !Array.isArray(f.conditions) ||
    f.conditions.length > MAX_CONDITIONS
  )
    return NO_FILTERS;
  const conditions = f.conditions.map(readCondition);
  if (conditions.some((c) => c === null)) return NO_FILTERS;
  return { match: f.match, conditions: conditions as FilterCondition[] };
}

/** What the list query receives: finished conditions only, or nothing. */
export function serverFilters(filters: CustomerFilterState) {
  const conditions = filters.conditions.filter(isReady).map((condition) =>
    condition.field === "province"
      ? condition.op === "empty"
        ? { field: "province" as const, op: "empty" as const }
        : {
            field: "province" as const,
            op: "contains" as const,
            text: condition.text.trim(),
          }
      : condition.field === "tags"
        ? {
            field: "tags" as const,
            op: condition.op,
            tagIds: [...condition.tagIds],
          }
        : condition,
  );
  return conditions.length ? { match: filters.match, conditions } : undefined;
}
