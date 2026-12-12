/**
 * The arrangement the page shows, and the edits customization makes to it.
 * Yours wins, then the warehouse default, then the registry default
 * (`widgets/registry.ts`). Pure functions: every edit returns a new layout.
 */
import {
  BUILT_IN_DASHBOARD_TABS,
  MAX_DASHBOARD_TABS,
  MAX_TAB_WIDGETS,
  isBuiltInDashboardTab,
  type DashboardLayoutTab,
  type DashboardWidgetKey,
} from "../../../convex/model/dashboard/layout";
import {
  DEFAULT_LAYOUT,
  WIDGETS,
  defaultLayout,
  type PlacedWidget,
  type WidgetKey,
  type WidgetSize,
} from "./widgets/registry";

/** Compile-time check: the registry lists exactly the keys the server accepts. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const registryMatchesServer: Same<WidgetKey, DashboardWidgetKey> = true;
void registryMatchesServer;

export interface LayoutTab {
  readonly id: string;
  /** Absent on a built-in tab that keeps its own name. */
  readonly name?: string | undefined;
  readonly hidden: boolean;
  readonly widgets: readonly PlacedWidget[];
}
export type Layout = readonly LayoutTab[];

export interface SavedLayouts {
  readonly own: {
    readonly tabs: readonly DashboardLayoutTab[] | null;
    readonly version: number;
  };
  readonly warehouseDefault: {
    readonly tabs: readonly DashboardLayoutTab[] | null;
    readonly version: number;
  };
}
export type LayoutSource = "own" | "default" | "registry";

/**
 * The registry default. Every built-in tab is in it, so a layout saved from
 * it keeps them all: Space without placements is there, hidden.
 */
export function registryLayout(hasPlacements: boolean): Layout {
  const shown = defaultLayout(hasPlacements);
  return BUILT_IN_DASHBOARD_TABS.map((id) => {
    const tab = shown.find((entry) => entry.tab === id);
    return { id, hidden: !tab, widgets: tab?.widgets ?? DEFAULT_LAYOUT[id] };
  });
}

/** A size the widget supports: a stored one it lost falls back to its first. */
const supportedSize = (key: WidgetKey, size: WidgetSize): WidgetSize =>
  (WIDGETS[key].sizes as readonly WidgetSize[]).includes(size)
    ? size
    : WIDGETS[key].sizes[0];

/**
 * A stored layout as the page uses it: known widgets at supported sizes, and
 * a built-in tab it lacks added hidden, so the Tabs sheet can show it again.
 */
export const fromStored = (tabs: readonly DashboardLayoutTab[]): Layout => [
  ...tabs.map((tab) => ({
    id: tab.id,
    ...(tab.name ? { name: tab.name } : {}),
    hidden: tab.hidden,
    widgets: tab.widgets.flatMap(({ key, size }) =>
      key in WIDGETS
        ? [
            {
              key: key as WidgetKey,
              size: supportedSize(key as WidgetKey, size),
            },
          ]
        : [],
    ),
  })),
  ...BUILT_IN_DASHBOARD_TABS.filter(
    (id) => !tabs.some((tab) => tab.id === id),
  ).map((id) => ({ id, hidden: true, widgets: DEFAULT_LAYOUT[id] })),
];

/** The warehouse default, or the registry's when none is set. */
export function warehouseDefaultLayout(
  saved: SavedLayouts,
  hasPlacements: boolean,
) {
  return saved.warehouseDefault.tabs
    ? {
        tabs: fromStored(saved.warehouseDefault.tabs),
        source: "default" as const,
      }
    : { tabs: registryLayout(hasPlacements), source: "registry" as const };
}

export function effectiveLayout(
  saved: SavedLayouts,
  hasPlacements: boolean,
): { readonly tabs: Layout; readonly source: LayoutSource } {
  return saved.own.tabs
    ? { tabs: fromStored(saved.own.tabs), source: "own" }
    : warehouseDefaultLayout(saved, hasPlacements);
}

/**
 * The tabs the strip shows. A linked built-in tab still opens when this
 * layout hides or lacks it (Space without placements shows its empty state).
 */
export function shownTabs(layout: Layout, linked: string | null): Layout {
  const visible = layout.filter((tab) => !tab.hidden);
  if (
    !linked ||
    visible.some((tab) => tab.id === linked) ||
    !isBuiltInDashboardTab(linked)
  )
    return visible;
  const stored = layout.find((tab) => tab.id === linked);
  const extra: LayoutTab = {
    id: linked,
    ...(stored?.name ? { name: stored.name } : {}),
    hidden: false,
    widgets: stored?.widgets ?? DEFAULT_LAYOUT[linked],
  };
  // In registry order among the built-in tabs.
  const order = (id: string) =>
    isBuiltInDashboardTab(id)
      ? BUILT_IN_DASHBOARD_TABS.indexOf(id)
      : BUILT_IN_DASHBOARD_TABS.length;
  const at = visible.findIndex((tab) => order(tab.id) > order(linked));
  return at < 0
    ? [...visible, extra]
    : [...visible.slice(0, at), extra, ...visible.slice(at)];
}

/** The layout in the shape saves take. */
export const toStored = (layout: Layout): DashboardLayoutTab[] =>
  layout.map((tab) => ({
    id: tab.id,
    ...(tab.name ? { name: tab.name } : {}),
    hidden: tab.hidden,
    widgets: tab.widgets.map(({ key, size }) => ({ key, size })),
  }));

/* Edits ------------------------------------------------------------------ */

const move = <T>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined)
    next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
};

const withTab = (
  layout: Layout,
  tabId: string,
  change: (tab: LayoutTab) => LayoutTab,
): Layout => layout.map((tab) => (tab.id === tabId ? change(tab) : tab));

export const setWidgetOrder = (
  layout: Layout,
  tabId: string,
  keys: readonly WidgetKey[],
): Layout =>
  withTab(layout, tabId, (tab) => ({
    ...tab,
    widgets: keys.flatMap((key) => tab.widgets.filter((w) => w.key === key)),
  }));

export const moveWidget = (
  layout: Layout,
  tabId: string,
  key: WidgetKey,
  by: -1 | 1,
): Layout =>
  withTab(layout, tabId, (tab) => {
    const from = tab.widgets.findIndex((widget) => widget.key === key);
    return from < 0
      ? tab
      : { ...tab, widgets: move(tab.widgets, from, from + by) };
  });

/** Half ↔ full, when the widget supports both. */
export const toggleWidth = (
  layout: Layout,
  tabId: string,
  key: WidgetKey,
): Layout =>
  withTab(layout, tabId, (tab) => ({
    ...tab,
    widgets: tab.widgets.map((widget) => {
      if (widget.key !== key) return widget;
      const sizes: readonly WidgetSize[] = WIDGETS[key].sizes;
      const next = sizes[(sizes.indexOf(widget.size) + 1) % sizes.length]!;
      return { ...widget, size: next };
    }),
  }));

export const removeWidget = (
  layout: Layout,
  tabId: string,
  key: WidgetKey,
): Layout =>
  withTab(layout, tabId, (tab) => ({
    ...tab,
    widgets: tab.widgets.filter((widget) => widget.key !== key),
  }));

export const canAddWidget = (tab: LayoutTab, key: WidgetKey) =>
  tab.widgets.length < MAX_TAB_WIDGETS &&
  !tab.widgets.some((widget) => widget.key === key);

export const addWidget = (
  layout: Layout,
  tabId: string,
  key: WidgetKey,
): Layout =>
  withTab(layout, tabId, (tab) =>
    canAddWidget(tab, key)
      ? {
          ...tab,
          widgets: [...tab.widgets, { key, size: WIDGETS[key].sizes[0] }],
        }
      : tab,
  );

export const moveTab = (layout: Layout, tabId: string, by: -1 | 1): Layout => {
  const from = layout.findIndex((tab) => tab.id === tabId);
  return from < 0 ? layout : move(layout, from, from + by);
};

/** An empty name puts a built-in tab back on its own name. */
export const renameTab = (
  layout: Layout,
  tabId: string,
  name: string,
): Layout =>
  withTab(layout, tabId, (tab) => {
    const { name: _old, ...rest } = tab;
    void _old;
    return name.length === 0 && isBuiltInDashboardTab(tab.id)
      ? rest
      : { ...rest, name };
  });

/** Never hides the last tab that shows. */
export const toggleTab = (layout: Layout, tabId: string): Layout => {
  const tab = layout.find((entry) => entry.id === tabId);
  if (!tab) return layout;
  if (!tab.hidden && layout.filter((entry) => !entry.hidden).length === 1)
    return layout;
  return withTab(layout, tabId, (entry) => ({
    ...entry,
    hidden: !entry.hidden,
  }));
};

/** Your own tabs can be removed; built-in ones only hidden. */
export const removeTab = (layout: Layout, tabId: string): Layout =>
  isBuiltInDashboardTab(tabId) ||
  layout.filter((tab) => !tab.hidden && tab.id !== tabId).length === 0
    ? layout
    : layout.filter((tab) => tab.id !== tabId);

export const canAddTab = (layout: Layout) => layout.length < MAX_DASHBOARD_TABS;

/** A new empty tab of your own, and its ID. */
export function addTab(layout: Layout, name: string) {
  let id: string;
  do id = `t-${Math.random().toString(36).slice(2, 8)}`;
  while (layout.some((tab) => tab.id === id));
  return {
    id,
    layout: canAddTab(layout)
      ? [...layout, { id, name, hidden: false, widgets: [] }]
      : layout,
  };
}
