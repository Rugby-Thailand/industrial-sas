import type { Id } from "../../../convex/_generated/dataModel";

export type PresenceField = "contact" | "phone" | "address" | "taxId" | "notes";
export type FilterField = "tags" | "province" | PresenceField;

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
  | { readonly field: PresenceField; readonly op: "set" | "empty" };

export interface CustomerFilterState {
  readonly match: "all" | "any";
  readonly conditions: readonly FilterCondition[];
}

export const NO_FILTERS: CustomerFilterState = { match: "all", conditions: [] };
export const MAX_CONDITIONS = 8;
const PRESENCE: readonly string[] = [
  "contact",
  "phone",
  "address",
  "taxId",
  "notes",
];

export function newCondition(field: FilterField): FilterCondition {
  if (field === "tags") return { field, op: "any", tagIds: [] };
  if (field === "province") return { field, op: "contains", text: "" };
  return { field, op: "set" };
}

/** A condition with nothing chosen yet does not filter. */
export function isReady(condition: FilterCondition) {
  if (condition.field === "tags") return condition.tagIds.length > 0;
  if (condition.field === "province")
    return condition.op === "empty" || condition.text.trim() !== "";
  return true;
}

function readCondition(value: unknown): FilterCondition | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const c = value as Record<string, unknown>;
  if (
    c.field === "tags" &&
    (c.op === "any" || c.op === "all" || c.op === "none") &&
    Array.isArray(c.tagIds) &&
    c.tagIds.length <= 50 &&
    c.tagIds.every((id) => typeof id === "string" && id.length < 64)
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
    c.text.length <= 200
  )
    return { field: "province", op: c.op, text: c.text };
  if (
    typeof c.field === "string" &&
    PRESENCE.includes(c.field) &&
    (c.op === "set" || c.op === "empty")
  )
    return { field: c.field as PresenceField, op: c.op };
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
