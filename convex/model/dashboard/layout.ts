/**
 * Inventory dashboard customization, shared by client and server: the widget
 * keys a saved layout may hold, the tab and name limits, and the checks a
 * layout or a saved view must pass. The client's widget registry
 * (`src/features/inventoryDashboard/widgets/registry.ts`) must list exactly
 * these keys; a new widget is added here first.
 */

export const DASHBOARD_WIDGET_KEYS = [
  "doNow",
  "lateTile",
  "soonTile",
  "howLate",
  "lateList",
  "shipSoon",
  "lateByCustomer",
  "longerThanUsual",
  "jobsInStock",
  "oldStock",
  "stockAge",
  "byCustomer",
  "spaceUsed",
  "fullZones",
  "zoneList",
  "spaceMap",
  "spaceInsights",
  "onTime",
  "daysInStock",
  "deliveryPerformance",
  "flow",
  "palletFlow",
  "oldStockShare",
  "daysInStockByCustomer",
  "dataQuality",
] as const;
export type DashboardWidgetKey = (typeof DASHBOARD_WIDGET_KEYS)[number];

export const DASHBOARD_WIDGET_SIZES = ["half", "full"] as const;
export type DashboardWidgetSize = (typeof DASHBOARD_WIDGET_SIZES)[number];

/** The tabs every warehouse starts with; their names come from the page copy. */
export const BUILT_IN_DASHBOARD_TABS = [
  "today",
  "delivery",
  "space",
  "stats",
] as const;
export type BuiltInDashboardTab = (typeof BUILT_IN_DASHBOARD_TABS)[number];

export const MAX_DASHBOARD_TABS = 8;
export const MAX_TAB_WIDGETS = 24;
/** Tab and view names, in characters after trimming. */
export const MAX_DASHBOARD_NAME = 40;
/** Saved views one person keeps per warehouse, and shared views per warehouse. */
export const MAX_DASHBOARD_VIEWS = 20;
/** Versions stop here; a layout saved a million times is refused. */
export const MAX_DASHBOARD_VERSION = 1_000_000;
/** Lowercase letters, digits and dashes: built-in names or `t-…` for your own. */
export const DASHBOARD_TAB_ID = /^[a-z0-9][a-z0-9-]{0,31}$/u;
export const DASHBOARD_REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/u;
/**
 * The shape of a Convex document ID, as customer and building filters carry
 * them. Reads still drop one that is not of the warehouse.
 */
export const DASHBOARD_FILTER_ID = /^[0-9a-z]{16,64}$/u;

export interface DashboardLayoutWidget {
  readonly key: string;
  readonly size: DashboardWidgetSize;
}
export interface DashboardLayoutTab {
  readonly id: string;
  /** Absent on a built-in tab that keeps its own name. */
  readonly name?: string;
  readonly hidden: boolean;
  readonly widgets: readonly DashboardLayoutWidget[];
}

export const isDashboardWidgetKey = (
  value: unknown,
): value is DashboardWidgetKey =>
  typeof value === "string" &&
  (DASHBOARD_WIDGET_KEYS as readonly string[]).includes(value);

export const isBuiltInDashboardTab = (
  value: unknown,
): value is BuiltInDashboardTab =>
  typeof value === "string" &&
  (BUILT_IN_DASHBOARD_TABS as readonly string[]).includes(value);

/** Spaces trimmed and runs of whitespace joined, as the name is stored. */
export const cleanDashboardName = (name: string) =>
  name.trim().replace(/\s+/gu, " ");

export type DashboardNameProblem = "NAME_REQUIRED" | "NAME_TOO_LONG";

/** Characters, not UTF-16 units, so Thai and emoji count as people see them. */
export function dashboardNameProblem(
  name: string,
): DashboardNameProblem | null {
  const clean = cleanDashboardName(name);
  if (clean.length === 0) return "NAME_REQUIRED";
  return [...clean].length > MAX_DASHBOARD_NAME ? "NAME_TOO_LONG" : null;
}

export type DashboardLayoutProblem =
  | { readonly code: "NO_TABS" | "TOO_MANY_TABS" | "NO_VISIBLE_TAB" }
  | {
      readonly code: "TAB_ID_INVALID" | "TAB_ID_DUPLICATE";
      readonly tabId: string;
    }
  | {
      readonly code: DashboardNameProblem | "TOO_MANY_WIDGETS";
      readonly tabId: string;
    }
  | {
      readonly code: "WIDGET_UNKNOWN" | "WIDGET_DUPLICATE";
      readonly tabId: string;
      readonly key: string;
    };

/**
 * The first reason a layout may not be saved, or null. At least one tab
 * shows; a widget appears at most once per tab (any widget may go on any
 * tab); your own tabs need a name.
 */
export function dashboardLayoutProblem(
  tabs: readonly DashboardLayoutTab[],
): DashboardLayoutProblem | null {
  if (tabs.length === 0) return { code: "NO_TABS" };
  if (tabs.length > MAX_DASHBOARD_TABS) return { code: "TOO_MANY_TABS" };
  if (tabs.every((tab) => tab.hidden)) return { code: "NO_VISIBLE_TAB" };
  const ids = new Set<string>();
  for (const tab of tabs) {
    if (!DASHBOARD_TAB_ID.test(tab.id))
      return { code: "TAB_ID_INVALID", tabId: tab.id };
    if (ids.has(tab.id)) return { code: "TAB_ID_DUPLICATE", tabId: tab.id };
    ids.add(tab.id);
    if (tab.name !== undefined || !isBuiltInDashboardTab(tab.id)) {
      const problem = dashboardNameProblem(tab.name ?? "");
      if (problem !== null) return { code: problem, tabId: tab.id };
    }
    if (tab.widgets.length > MAX_TAB_WIDGETS)
      return { code: "TOO_MANY_WIDGETS", tabId: tab.id };
    const keys = new Set<string>();
    for (const { key } of tab.widgets) {
      if (!isDashboardWidgetKey(key))
        return { code: "WIDGET_UNKNOWN", tabId: tab.id, key };
      if (keys.has(key))
        return { code: "WIDGET_DUPLICATE", tabId: tab.id, key };
      keys.add(key);
    }
  }
  return null;
}

/** The layout as stored: names cleaned, and only the fields a layout has. */
export const cleanDashboardLayout = (
  tabs: readonly DashboardLayoutTab[],
): DashboardLayoutTab[] =>
  tabs.map((tab) => ({
    id: tab.id,
    ...(tab.name === undefined ? {} : { name: cleanDashboardName(tab.name) }),
    hidden: tab.hidden,
    widgets: tab.widgets.map(({ key, size }) => ({ key, size })),
  }));

/** Field-for-field equality, in order. */
export const sameDashboardLayout = (
  left: readonly DashboardLayoutTab[] | null,
  right: readonly DashboardLayoutTab[] | null,
) =>
  JSON.stringify(left === null ? null : cleanDashboardLayout(left)) ===
  JSON.stringify(right === null ? null : cleanDashboardLayout(right));

/**
 * A saved layout with what the registry no longer knows dropped: a removed
 * widget key, or a tab whose id became invalid. Reads use it, so a widget
 * retired from the registry never breaks a stored layout.
 */
export function knownDashboardLayout(
  tabs: readonly DashboardLayoutTab[],
): DashboardLayoutTab[] {
  return tabs
    .filter((tab) => DASHBOARD_TAB_ID.test(tab.id))
    .map((tab) => ({
      ...tab,
      widgets: tab.widgets.filter(({ key }) => isDashboardWidgetKey(key)),
    }));
}

/** Short audit text: `today:5,t-mine:2(hidden)`. */
export const describeDashboardLayout = (
  tabs: readonly DashboardLayoutTab[] | null,
) =>
  tabs === null
    ? "registry default"
    : tabs
        .map(
          (tab) =>
            `${tab.id}:${tab.widgets.length}${tab.hidden ? "(hidden)" : ""}`,
        )
        .join(",");
