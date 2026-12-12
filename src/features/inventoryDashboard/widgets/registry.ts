/**
 * The inventory dashboard's widgets and its default layout. Pure data: each
 * widget names its group, the widths it supports, the warehouse settings it
 * reads and the dashboard query that feeds it. The screen maps keys to
 * components; customization (PR 7) validates saved layouts against these keys.
 */
import type { DashboardSettingField } from "../../../../convex/model/dashboard/settings";

export const DASHBOARD_TABS = ["today", "delivery", "space", "stats"] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export type WidgetGroup = "alerts" | "delivery" | "stock" | "space" | "stats";
export type WidgetSize = "half" | "full";
/** The `convex/dashboard` read behind a widget; equal reads share one subscription. */
export type WidgetQuery =
  "alerts" | "late" | "soon" | "aging" | "byCustomer" | "zones" | "stats";
/**
 * What a widget's numbers describe: `live` answers now whatever the period,
 * `stock` is the stock on hand today, `period` sums the selected period.
 */
export type WidgetTime = "live" | "stock" | "period";

export interface WidgetDefinition {
  readonly group: WidgetGroup;
  readonly sizes: readonly WidgetSize[];
  readonly settings: readonly DashboardSettingField[];
  readonly query: WidgetQuery;
  readonly time: WidgetTime;
}

export const WIDGETS = {
  doNow: {
    group: "alerts",
    sizes: ["full"],
    settings: ["soonDays", "veryLateDays", "oldStockDays", "zoneFullPct"],
    query: "alerts",
    time: "live",
  },
  lateTile: {
    group: "alerts",
    sizes: ["half"],
    settings: ["veryLateDays"],
    query: "alerts",
    time: "live",
  },
  soonTile: {
    group: "alerts",
    sizes: ["half"],
    settings: ["soonDays"],
    query: "alerts",
    time: "live",
  },
  howLate: {
    group: "delivery",
    sizes: ["full"],
    settings: ["veryLateDays"],
    query: "alerts",
    time: "live",
  },
  lateList: {
    group: "delivery",
    sizes: ["full"],
    settings: [],
    query: "late",
    time: "live",
  },
  shipSoon: {
    group: "delivery",
    sizes: ["full"],
    settings: ["soonDays"],
    query: "soon",
    time: "live",
  },
  lateByCustomer: {
    group: "delivery",
    sizes: ["full"],
    settings: [],
    query: "byCustomer",
    time: "live",
  },
  longerThanUsual: {
    group: "delivery",
    sizes: ["full"],
    settings: ["longerThanUsual"],
    query: "byCustomer",
    time: "live",
  },
  jobsInStock: {
    group: "stock",
    sizes: ["half"],
    settings: [],
    query: "aging",
    time: "stock",
  },
  oldStock: {
    group: "stock",
    sizes: ["half", "full"],
    settings: ["oldStockDays"],
    query: "aging",
    time: "stock",
  },
  stockAge: {
    group: "stock",
    sizes: ["full"],
    settings: ["oldStockDays"],
    query: "aging",
    time: "stock",
  },
  byCustomer: {
    group: "stock",
    sizes: ["full"],
    settings: [],
    query: "byCustomer",
    time: "stock",
  },
  spaceUsed: {
    group: "space",
    sizes: ["half"],
    settings: [],
    query: "zones",
    time: "live",
  },
  fullZones: {
    group: "space",
    sizes: ["half"],
    settings: ["zoneFullPct"],
    query: "zones",
    time: "live",
  },
  zoneList: {
    group: "space",
    sizes: ["full"],
    settings: ["zoneFullPct"],
    query: "zones",
    time: "live",
  },
  onTime: {
    group: "stats",
    sizes: ["half"],
    settings: [],
    query: "stats",
    time: "period",
  },
  daysInStock: {
    group: "stats",
    sizes: ["half"],
    settings: [],
    query: "stats",
    time: "period",
  },
  deliveryPerformance: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "stats",
    time: "period",
  },
  flow: {
    group: "stats",
    sizes: ["full"],
    settings: [],
    query: "stats",
    time: "period",
  },
} as const satisfies Record<string, WidgetDefinition>;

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
  space: [place("spaceUsed"), place("fullZones"), place("zoneList")],
  stats: [
    place("deliveryPerformance"),
    place("flow"),
    place("stockAge"),
    place("byCustomer"),
    place("oldStock", "full"),
  ],
};

/**
 * The default tabs and their widgets. Space counts registered pallets, so a
 * warehouse without placements leaves out the Space tab and Space widgets.
 */
export function defaultLayout(hasPlacements: boolean) {
  return DASHBOARD_TABS.filter((tab) => hasPlacements || tab !== "space").map(
    (tab) => ({
      tab,
      widgets: DEFAULT_LAYOUT[tab].filter(
        ({ key }) => hasPlacements || WIDGETS[key].group !== "space",
      ),
    }),
  );
}
