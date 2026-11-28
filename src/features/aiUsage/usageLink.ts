import { FEATURES, type Feature } from "../../../convex/model/aiUsage/usage";
import { isIsoDate } from "../../../convex/model/hr/calendar";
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
  /**
   * An opaque saved-view key (see `convex/aiUsage/views.ts`). It stands
   * alone: combined with any other owned key the link is invalid.
   */
  readonly viewKey: string | null;
}

/** The public, reproducible part of a view: never the saved-view key. */
export type PublicUsageView = Omit<UsageLink, "invalid" | "viewKey">;
const VIEW_KEY = /^[0-9a-f]{32}$/;

/** Owned query parameters; every other parameter and the hash are preserved. */
export const LINK_KEYS = [
  "period",
  "from",
  "to",
  "feature",
  "group",
  "sort",
  "view",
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
  // A repeated owned key is ambiguous: it is refused, never first-wins.
  const repeated = new Set(
    LINK_KEYS.filter((key) => query.getAll(key).length > 1),
  );
  const get = (key: (typeof LINK_KEYS)[number]) =>
    repeated.has(key) ? null : query.get(key);
  const period = pick(PERIODS, get("period"), "month");
  const feature = pick<"" | Feature>(FEATURES, get("feature"), "");
  const group = pick(GROUPS, get("group"), "detail");
  const sort = pick(SORTS, get("sort"), "usd");
  const from = get("from"),
    to = get("to");
  let invalid =
    repeated.size > 0 ||
    period.invalid ||
    feature.invalid ||
    group.invalid ||
    sort.invalid;
  let resolved: Period = period.value,
    dates: DateRange | null = null;
  if (resolved === "custom") {
    // Exact YYYY-MM-DD only: padded or otherwise non-canonical text is
    // refused rather than normalized, so the server reads what was checked.
    if (isIsoDate(from) && isIsoDate(to) && !validateDateRange(from, to))
      dates = { from, to };
    else {
      invalid = true;
      resolved = "month";
    }
  } else if (from !== null || to !== null) invalid = true;
  const view = get("view");
  let viewKey: string | null = null;
  if (query.has("view")) {
    const alone = LINK_KEYS.every((key) => key === "view" || !query.has(key));
    if (view !== null && alone && VIEW_KEY.test(view)) viewKey = view;
    else invalid = true;
  }
  if (query.has("view") && viewKey === null)
    return {
      period: "month",
      dates: null,
      feature: "",
      group: "detail",
      sort: "usd",
      invalid: true,
      viewKey: null,
    };
  return {
    period: resolved,
    dates,
    feature: feature.value,
    group: group.value,
    sort: sort.value,
    invalid,
    viewKey,
  };
}

/** Replaces every owned key with the saved-view key alone. */
export function writeViewKey(query: URLSearchParams, viewKey: string) {
  for (const key of LINK_KEYS) query.delete(key);
  query.set("view", viewKey);
}

/**
 * A shareable link to this view: the current path with only the allowlisted
 * keys, without other query parameters or the hash.
 */
export function usageViewHref(
  location: Pick<Location, "origin" | "pathname">,
  view: PublicUsageView,
): string {
  const query = new URLSearchParams();
  writeUsageLink(query, view);
  const search = query.toString();
  return `${location.origin}${location.pathname}${search ? `?${search}` : ""}`;
}

/** Writes exactly the allowlist; defaults are omitted to keep links short. */
export function writeUsageLink(query: URLSearchParams, view: PublicUsageView) {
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
