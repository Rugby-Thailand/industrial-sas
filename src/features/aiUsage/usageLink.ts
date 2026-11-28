import { FEATURES, type Feature } from "../../../convex/model/aiUsage/usage";
import { validateDateRange, type DateRange, type Period } from "./report";

/**
 * The reproducible part of an AI usage view, kept in the page URL. Only this
 * allowlist is ever written: enumerated values and calendar dates. Member and
 * warehouse IDs or names, requested models and environments stay out of the
 * link, so a shared or bookmarked URL reveals nothing about a tenant and
 * resolves only against the reader's own authorized organization and its
 * timezone.
 */
export const GROUPS = [
  "detail",
  "user",
  "warehouse",
  "feature",
  "model",
] as const;
export type Group = (typeof GROUPS)[number];
export const SORTS = ["usd", "calls"] as const;
export type Sort = (typeof SORTS)[number];

export interface UsageLink {
  readonly period: Period;
  readonly dates: DateRange | null;
  readonly feature: "" | Feature;
  readonly group: Group;
  readonly sort: Sort;
  /** A present owned parameter was not valid and its default is shown instead. */
  readonly invalid: boolean;
}

/** Owned query parameters; every other parameter and the hash are preserved. */
export const LINK_KEYS = [
  "period",
  "from",
  "to",
  "feature",
  "group",
  "sort",
] as const;
export const LINK_EVENT = "ai-usage-view";

const PERIODS: readonly Period[] = ["month", "today", "week", "custom"];
const pick = <T extends string>(
  values: readonly T[],
  raw: string | null,
  fallback: T,
): { value: T; invalid: boolean } =>
  raw === null
    ? { value: fallback, invalid: false }
    : values.includes(raw as T)
      ? { value: raw as T, invalid: false }
      : { value: fallback, invalid: true };

export function readUsageLink(search: string): UsageLink {
  const query = new URLSearchParams(search);
  const period = pick(PERIODS, query.get("period"), "month");
  const feature = pick<"" | Feature>(FEATURES, query.get("feature"), "");
  const group = pick(GROUPS, query.get("group"), "detail");
  const sort = pick(SORTS, query.get("sort"), "usd");
  const from = query.get("from"),
    to = query.get("to");
  let invalid =
    period.invalid || feature.invalid || group.invalid || sort.invalid;
  let resolved: Period = period.value,
    dates: DateRange | null = null;
  if (resolved === "custom") {
    if (from !== null && to !== null && !validateDateRange(from, to))
      dates = { from, to };
    else {
      invalid = true;
      resolved = "month";
    }
  } else if (from !== null || to !== null) invalid = true;
  return {
    period: resolved,
    dates,
    feature: feature.value,
    group: group.value,
    sort: sort.value,
    invalid,
  };
}

/** Writes exactly the allowlist; defaults are omitted to keep links short. */
export function writeUsageLink(
  query: URLSearchParams,
  view: Omit<UsageLink, "invalid">,
) {
  for (const key of LINK_KEYS) query.delete(key);
  if (view.period !== "month") query.set("period", view.period);
  if (view.period === "custom" && view.dates) {
    query.set("from", view.dates.from);
    query.set("to", view.dates.to);
  }
  if (view.feature) query.set("feature", view.feature);
  if (view.group !== "detail") query.set("group", view.group);
  if (view.sort !== "usd") query.set("sort", view.sort);
}
