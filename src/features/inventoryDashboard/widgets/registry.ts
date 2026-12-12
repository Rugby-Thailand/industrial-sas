/**
 * The inventory dashboard's widgets and its default layout. Pure data: each
 * widget names its group, the widths it supports, the warehouse settings it
 * reads and the dashboard query that feeds it. The screen maps keys to
 * components. Saved layouts hold these keys, so `WIDGETS` must list exactly
 * the keys in `convex/model/dashboard/layout.ts`, which the server checks.
 */
import type { DashboardWidgetKey } from "../../../../convex/model/dashboard/layout";
import type { DashboardSettingField } from "../../../../convex/model/dashboard/settings";

export const DASHBOARD_TABS = ["today", "delivery", "space", "stats"] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export type WidgetGroup = "alerts" | "delivery" | "stock" | "space" | "stats";
export type WidgetSize = "half" | "full";
/** The `convex/dashboard` read behind a widget; equal reads share one subscription. */
export type WidgetQuery =
  | "alerts"
  | "late"
  | "soon"
  | "aging"
  | "byCustomer"
  | "zones"
  | "spaceHistory"
  | "stats"
  | "statsByCustomer"
  | "quality";
/**
 * What a widget's numbers describe: `live` answers now whatever the period,
 * `stock` is the stock on hand today, `period` sums the selected period.
 */
export type WidgetTime = "live" | "stock" | "period";

export const FILTER_NAMES = [
  "customerIds",
  "buildingIds",
  "storageFormats",
  "lateOnly",
] as const;
export type FilterName = (typeof FILTER_NAMES)[number];
/** Job reads apply every filter. */
const JOBS = FILTER_NAMES;
/** Floor use is by registered pallets, which have only a building. */
export const ZONE_FILTERS = ["buildingIds"] as const;
/** Daily history is kept per customer only. */
const HISTORY = ["customerIds"] as const;

export interface WidgetDefinition {
  readonly group: WidgetGroup;
  readonly sizes: readonly WidgetSize[];
  readonly settings: readonly DashboardSettingField[];
  readonly query: WidgetQuery;
  readonly time: WidgetTime;
  /** The page filters its read applies; any other active filter gets a note. */
  readonly filters: readonly FilterName[];
  /** Counts registered pallets: left out of the default layout without placements. */
  readonly pallets?: true;
}

export const WIDGETS = {
  doNow: {
    group: "alerts",
    sizes: ["full"],
    settings: ["soonDays", "veryLateDays", "oldStockDays", "zoneFullPct"],
    query: "alerts",
    time: "live",
    filters: JOBS,
  },
  lateTile: {
    group: "alerts",
    sizes: ["half", "full"],
    settings: ["veryLateDays"],
    query: "alerts",
    time: "live",
    filters: JOBS,
  },
  soonTile: {
    group: "alerts",
    sizes: ["half", "full"],
    settings: ["soonDays"],
    query: "alerts",
    time: "live",
    filters: JOBS,
  },
  howLate: {
    group: "delivery",
    sizes: ["full"],
    settings: ["veryLateDays"],
    query: "alerts",
    time: "live",
    filters: JOBS,
  },
  lateList: {
    group: "delivery",
    sizes: ["full"],
    settings: [],
    query: "late",
    time: "live",
    filters: JOBS,
  },
  shipSoon: {
    group: "delivery",
    sizes: ["full"],
    settings: ["soonDays"],
    query: "soon",
    time: "live",
    filters: JOBS,
  },
  lateByCustomer: {
    group: "delivery",
    sizes: ["full"],
    settings: [],
    query: "byCustomer",
    time: "live",
    filters: JOBS,
  },
  longerThanUsual: {
    group: "delivery",
    sizes: ["full"],
    settings: ["longerThanUsual"],
    query: "byCustomer",
    time: "live",
    filters: JOBS,
  },
  jobsInStock: {
    group: "stock",
    sizes: ["half", "full"],
    settings: [],
    query: "aging",
    time: "stock",
    filters: JOBS,
  },
  oldStock: {
    group: "stock",
    sizes: ["half", "full"],
    settings: ["oldStockDays"],
    query: "aging",
    time: "stock",
    filters: JOBS,
  },
  stockAge: {
    group: "stock",
    sizes: ["full"],
    settings: ["oldStockDays"],
    query: "aging",
    time: "stock",
    filters: JOBS,
  },
  byCustomer: {
    group: "stock",
    sizes: ["full"],
    settings: [],
    query: "byCustomer",
    time: "stock",
    filters: JOBS,
  },
  spaceUsed: {
    group: "space",
    sizes: ["half"],
    settings: [],
    query: "zones",
    time: "live",
    filters: ZONE_FILTERS,
  },
  fullZones: {
    group: "space",
    sizes: ["half"],
    settings: ["zoneFullPct"],
    query: "zones",
    time: "live",
    filters: ZONE_FILTERS,
  },
  zoneList: {
    group: "space",
    sizes: ["full"],
    settings: ["zoneFullPct"],
    query: "zones",
    time: "live",
    filters: ZONE_FILTERS,
  },
  /** Floor plan filled to each zone's level; also reads `spaceHistory`. */
  spaceMap: {
    group: "space",
    sizes: ["full"],
    settings: ["zoneFullPct"],
    query: "zones",
    time: "live",
    filters: ZONE_FILTERS,
  },
  /** "What it means": often full, forecast, unused, height, storage condition. */
  spaceInsights: {
    group: "space",
    sizes: ["full"],
    settings: ["zoneFullPct"],
    query: "spaceHistory",
    time: "live",
    filters: ZONE_FILTERS,
  },
  onTime: {
    group: "stats",
    sizes: ["half", "full"],
    settings: [],
    query: "stats",
    time: "period",
    filters: HISTORY,
  },
  daysInStock: {
    group: "stats",
    sizes: ["half", "full"],
    settings: [],
    query: "stats",
    time: "period",
    filters: HISTORY,
  },
  deliveryPerformance: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "stats",
    time: "period",
    filters: HISTORY,
  },
  flow: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "stats",
    time: "period",
    filters: HISTORY,
  },
  /** Pallets are not linked to customers: the all-customers view only. */
  palletFlow: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "stats",
    time: "period",
    filters: [],
    pallets: true,
  },
  oldStockShare: {
    group: "stats",
    sizes: ["full"],
    settings: ["oldStockDays"],
    query: "stats",
    time: "period",
    filters: HISTORY,
  },
  daysInStockByCustomer: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "statsByCustomer",
    time: "period",
    filters: HISTORY,
  },
  /** Jobs in stock and pallets now; pallets have no customer or building. */
  dataQuality: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "quality",
    time: "live",
    filters: ["customerIds", "buildingIds", "storageFormats"],
  },
} as const satisfies Record<DashboardWidgetKey, WidgetDefinition>;

export type WidgetKey = keyof typeof WIDGETS;

export interface PlacedWidget {
  readonly key: WidgetKey;
  readonly size: WidgetSize;
}

const place = (key: WidgetKey, size: WidgetSize = WIDGETS[key].sizes[0]) => ({
  key,
  size,
});

/** The fixed layout of v1, one widget list per tab. */
export const DEFAULT_LAYOUT: Readonly<
  Record<DashboardTab, readonly PlacedWidget[]>
> = {
  today: [
    place("doNow"),
    place("jobsInStock"),
    place("spaceUsed"),
    place("onTime"),
    place("daysInStock"),
  ],
  delivery: [
    place("lateTile"),
    place("soonTile"),
    place("howLate"),
    place("lateList"),
    place("shipSoon"),
    place("lateByCustomer"),
    place("longerThanUsual"),
  ],
  space: [
    place("spaceUsed"),
    place("fullZones"),
    place("spaceMap"),
    place("spaceInsights"),
    place("zoneList"),
  ],
  stats: [
    place("deliveryPerformance"),
    place("flow"),
    place("palletFlow"),
    place("oldStockShare"),
    place("daysInStockByCustomer"),
    place("stockAge"),
    place("byCustomer"),
    place("oldStock", "full"),
    place("dataQuality"),
  ],
};

/**
 * The default tabs and their widgets. Space counts registered pallets, so a
 * warehouse without placements leaves out the Space tab, Space widgets and
 * other pallet widgets.
 */
export function defaultLayout(hasPlacements: boolean) {
  const shown = (definition: WidgetDefinition) =>
    hasPlacements || (definition.group !== "space" && !definition.pallets);
  return DASHBOARD_TABS.filter((tab) => hasPlacements || tab !== "space").map(
    (tab) => ({
      tab,
      widgets: DEFAULT_LAYOUT[tab].filter(({ key }) => shown(WIDGETS[key])),
    }),
  );
}
