"use client";

import { useQuery } from "@/lib/convex/react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { businessDate } from "../../../convex/model/finishedGoods/dailyHistory";
import type { DashboardSettingsValues } from "../../../convex/model/dashboard/settings";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { DataGate } from "@/components/system/DataGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useCan } from "@/hooks/useCan";
import { useDraftKey } from "@/hooks/useDraftKey";
import { cn } from "@/lib/utils";
import {
  NO_FILTERS,
  appliesEveryFilter,
  pickFilters,
  type DashboardFilterState,
  type DashboardLinkState,
} from "./dashboardState";
import { CustomizeBar } from "./CustomizeBar";
import {
  dashboardRefs,
  useAlerts,
  useCustomerChoices,
  useZones,
  type DashboardContext,
} from "./dashboardApi";
import { FilterBar, toolbarIcon } from "./FilterBar";
import {
  effectiveLayout,
  shownTabs,
  type LayoutTab,
  type SavedLayouts,
} from "./layout";
import { pagePeriod } from "./period";
import { SavedViews } from "./SavedViews";
import { SettingsSheet } from "./SettingsSheet";
import { useDashboardState } from "./useDashboardState";
import { afterRemoval, useFocusAfter } from "./useFocusAfter";
import { useLayoutEditor } from "./useLayoutEditor";
import { WIDGET_COMPONENTS } from "./widgets/components";
import { WIDGETS, ZONE_FILTERS } from "./widgets/registry";
import { isBuiltInDashboardTab } from "../../../convex/model/dashboard/layout";

// Customize mode (and its drag-and-drop library) loads only when opened.
const LayoutEditor = lazy(() =>
  import("./LayoutEditor").then((module) => ({ default: module.LayoutEditor })),
);

/**
 * The page header stays while grants, the session and the warehouse load;
 * the loaded dashboard puts its Customize icon in the header's slot.
 */
export function InventoryDashboardScreen() {
  const t = useTranslations("InventoryDashboard");
  const grants = useEffectiveGrants();
  const canRead = useCan("inventoryDashboard", "read");
  const scope = useDraftKey("inventory-dashboard");
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return (
    <>
      <PageHeader
        title={t("title")}
        helpText={t("summary")}
        backFallbackHref={null}
        compact
      >
        <span ref={setActions} className="contents" />
      </PageHeader>
      {grants?.ready !== true || scope === null ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : !canRead ? (
        <Notice
          tone="neutral"
          role="status"
          title={t("denied")}
          body={t("deniedBody")}
        />
      ) : (
        <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
          {(warehouseId) => (
            <WarehouseDashboard
              key={warehouseId}
              warehouseId={warehouseId}
              scope={`${scope}:${warehouseId}`}
              actions={actions}
            />
          )}
        </QueryGate>
      )}
    </>
  );
}

function WarehouseDashboard({
  warehouseId,
  scope,
  actions,
}: {
  readonly warehouseId: string;
  readonly scope: string;
  readonly actions: HTMLElement | null;
}) {
  const settings = useQuery(dashboardRefs.settings, { warehouseId });
  const layouts = useQuery(dashboardRefs.layouts, { warehouseId });
  return (
    <DataGate outcome={settings}>
      {(value) => (
        <DataGate outcome={layouts}>
          {(saved) => (
            <Dashboard
              warehouseId={warehouseId}
              scope={scope}
              settings={value.settings}
              settingsVersion={value.version}
              timezone={value.timezone}
              saved={saved}
              actions={actions}
            />
          )}
        </DataGate>
      )}
    </DataGate>
  );
}

/**
 * Today's business date in the organisation timezone. Re-read every minute
 * and on focus, so live widgets move to the new day after midnight.
 */
function useBusinessToday(timezone: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return businessDate(timezone, now);
}

function Dashboard({
  warehouseId,
  scope,
  settings,
  settingsVersion,
  timezone,
  saved,
  actions,
}: {
  readonly warehouseId: string;
  readonly scope: string;
  readonly settings: DashboardSettingsValues;
  readonly settingsVersion: number;
  readonly timezone: string;
  readonly saved: SavedLayouts;
  /** The page header's slot for the Customize icon. */
  readonly actions: HTMLElement | null;
}) {
  const t = useTranslations("InventoryDashboard");
  const tt = useTranslations("InventoryDashboard.tabs");
  const canConfigure = useCan("inventoryDashboard", "update");
  const today = useBusinessToday(timezone);
  const { state, update } = useDashboardState(scope);
  const linked = pickFilters(state);
  const base: DashboardContext = {
    warehouseId,
    today,
    timezone,
    filters: linked,
    page: pagePeriod(state.period, today, settings.cutoffDay),
    settings,
    hasPlacements: false,
  };
  // The whole warehouse: building choices, and whether Space has anything to show.
  // Keep the loaded warehouse metadata while a period step refreshes so the
  // toolbar and focus do not unmount (`WarehouseDashboard` keys by warehouseId).
  const warehouseRead = useZones(base, NO_FILTERS);
  const [lastWarehouse, setLastWarehouse] = useState<Extract<
    typeof warehouseRead,
    { status: "ready" }
  > | null>(null);
  if (
    warehouseRead.status === "ready" &&
    lastWarehouse?.value !== warehouseRead.value
  )
    setLastWarehouse(warehouseRead);
  const warehouse =
    warehouseRead.status === "loading" && lastWarehouse !== null
      ? lastWarehouse
      : warehouseRead;
  // Names for the customer chips, and which linked customers the backend rejects.
  const chosen = useCustomerChoices(
    warehouseId,
    { selected: linked.customerIds, namesOnly: true },
    linked.customerIds.length === 0,
  );
  const buildings =
    warehouse.status === "ready"
      ? warehouse.value.buildings.map((building) => ({
          id: building.id,
          label: building.name || building.code,
        }))
      : [];
  const customers =
    chosen.status === "ready"
      ? chosen.value.selected.map((row) => ({ id: row.id, label: row.name }))
      : [];
  // A malformed, deleted or other warehouse's ID from a link or a remembered
  // view is left out of every read and of the next view written.
  const filters: DashboardFilterState = {
    ...linked,
    customerIds:
      chosen.status === "ready"
        ? linked.customerIds.filter(
            (id) => !chosen.value.unknownIds.includes(id),
          )
        : linked.customerIds,
    buildingIds:
      warehouse.status === "ready"
        ? linked.buildingIds.filter((id) =>
            buildings.some((building) => building.id === id),
          )
        : linked.buildingIds,
  };
  const dropped =
    filters.customerIds.length !== linked.customerIds.length ||
    filters.buildingIds.length !== linked.buildingIds.length;
  const updateView = (patch: Partial<DashboardLinkState>) =>
    update(
      dropped
        ? {
            customerIds: filters.customerIds,
            buildingIds: filters.buildingIds,
            ...patch,
          }
        : patch,
    );
  const ctx: DashboardContext = {
    ...base,
    filters,
    hasPlacements:
      warehouse.status === "ready" && warehouse.value.hasPlacements,
  };
  const alerts = useAlerts(ctx);
  const editor = useLayoutEditor({
    warehouseId,
    scope,
    saved,
    hasPlacements: ctx.hasPlacements,
  });
  // The tab shown while customizing; Back leaves customize mode, not tabs.
  const [editTab, setEditTab] = useState<string | null>(null);
  // Entering or leaving customize mode removes the focused control
  // (Customize; ✕ or ✓): focus the mode's start or Customize.
  const root = useRef<HTMLDivElement>(null);
  const customizeButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfter();
  const wasEditing = useRef(editor.active);
  useEffect(() => {
    if (wasEditing.current === editor.active) return;
    wasEditing.current = editor.active;
    const lost = () =>
      document.activeElement === null ||
      document.activeElement === document.body;
    const start = () =>
      (editor.active
        ? root.current?.querySelector<HTMLElement>("[data-customize-start]")
        : customizeButton.current
      )?.focus();
    const focused = document.activeElement;
    if (focused === null || lost() || root.current?.contains(focused)) {
      start();
      return undefined;
    }
    // Focus on another control outside the page stays there, and so does
    // focus in a dialog (Save changes before leaving?). A closing dialog
    // keeps its button focused while it animates out, then returns focus to
    // a control that is gone: take focus that fell to the page.
    const dialog = focused.closest('[role="dialog"], [role="alertdialog"]');
    if (dialog === null) return undefined;
    return afterRemoval(dialog, () => {
      if (lost()) start();
    });
  }, [editor.active]);
  if (warehouse.status === "loading")
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const tabName = (tab: LayoutTab) =>
    tab.name || (isBuiltInDashboardTab(tab.id) ? tt(tab.id) : tab.id);
  const viewTabs = shownTabs(
    effectiveLayout(saved, ctx.hasPlacements).tabs,
    state.tab,
  );
  const viewCurrent =
    viewTabs.find((tab) => tab.id === state.tab) ?? viewTabs[0]!;
  const tabs = editor.active
    ? editor.tabs.filter((tab) => !tab.hidden)
    : viewTabs;
  const current = editor.active
    ? (tabs.find((tab) => tab.id === editTab) ??
      tabs.find((tab) => tab.id === viewCurrent.id) ??
      tabs[0]!)
    : viewCurrent;
  // A do-now row shows the tab that lists its jobs, as a tab press would
  // (replacing the view, not adding a Back step), and focuses that tab.
  const widgetCtx: DashboardContext = {
    ...ctx,
    openWidget: (key) => {
      const target = viewTabs.find((tab) =>
        tab.widgets.some((widget) => widget.key === key),
      );
      if (!target || target.id === current.id) return null;
      return () => {
        updateView({ tab: target.id === viewTabs[0]!.id ? null : target.id });
        focusAfter(() =>
          root.current?.querySelector<HTMLElement>(
            '[role="tab"][aria-selected="true"]',
          ),
        );
      };
    },
  };
  const badges: Partial<Record<string, Badge>> =
    alerts.status === "ready"
      ? {
          // Full zones join only when they see the same filters as the jobs.
          today: addBadges(
            alerts.value.late.count,
            ctx.hasPlacements && appliesEveryFilter(filters, ZONE_FILTERS)
              ? // A capped zone read could not count them.
                alerts.value.fullZones.capped
                ? null
                : alerts.value.fullZones.count
              : 0,
          ),
          delivery: alerts.value.late.count,
        }
      : {};
  return (
    <div
      ref={root}
      className={cn(
        "space-y-3",
        // A control that takes focus scrolls clear of the customize bar.
        editor.active && "[&_button]:scroll-mt-[4.25rem]",
      )}
    >
      {actions === null || editor.active
        ? null
        : createPortal(
            <IconButton
              ref={customizeButton}
              label={t("customize.open")}
              className={toolbarIcon}
              onClick={() => {
                setEditTab(current.id);
                editor.enter();
              }}
            >
              <SlidersHorizontal aria-hidden />
            </IconButton>,
            actions,
          )}
      {editor.active ? (
        <CustomizeBar
          editor={editor}
          tabName={tabName}
          onTabChange={setEditTab}
        />
      ) : null}
      <Tabs
        tabs={tabs.map((tab) => ({ id: tab.id, label: tabName(tab) }))}
        current={current.id}
        badges={editor.active ? {} : badges}
        onSelect={(tab) =>
          editor.active
            ? setEditTab(tab)
            : updateView({ tab: tab === tabs[0]!.id ? null : tab })
        }
        panel={
          editor.active ? (
            <Suspense
              fallback={
                <LedgerPanelStatus
                  state={{ kind: "LOADING" }}
                  label={t("loading")}
                />
              }
            >
              <LayoutEditor
                editor={editor}
                tab={current}
                tabName={tabName}
                settings={settings}
                canConfigure={canConfigure}
              />
            </Suspense>
          ) : (
            <>
              <FilterBar
                ctx={ctx}
                customers={customers}
                buildings={buildings}
                update={updateView}
                views={
                  <SavedViews
                    warehouseId={warehouseId}
                    current={{ ...filters, period: state.period }}
                    canConfigure={canConfigure}
                    apply={updateView}
                  />
                }
              />
              {current.widgets.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted">
                  {t("customize.emptyTabView")}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                  {current.widgets.map(({ key, size }) => {
                    const Widget = WIDGET_COMPONENTS[key];
                    return (
                      <Widget
                        key={key}
                        ctx={widgetCtx}
                        size={size}
                        definition={WIDGETS[key]}
                      />
                    );
                  })}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  {t("settingsSummary", {
                    cutoff: settings.cutoffDay,
                    soon: settings.soonDays,
                    old: settings.oldStockDays,
                    full: settings.zoneFullPct,
                  })}
                </p>
                {canConfigure ? (
                  <SettingsSheet
                    warehouseId={warehouseId}
                    settings={settings}
                    version={settingsVersion}
                  />
                ) : null}
              </div>
            </>
          )
        }
      />
    </div>
  );
}

/** Alerts on a tab; null when a capped read could not count them. */
type Badge = number | null;
const addBadges = (...counts: readonly Badge[]): Badge =>
  counts.some((count) => count === null)
    ? null
    : counts.reduce<number>((sum, count) => sum + count!, 0);

function Tabs({
  tabs: entries,
  current,
  badges,
  onSelect,
  panel,
}: {
  readonly tabs: readonly { readonly id: string; readonly label: string }[];
  readonly current: string;
  readonly badges: Partial<Record<string, Badge>>;
  readonly onSelect: (tab: string) => void;
  readonly panel: React.ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.tabs");
  const id = useId();
  const tabs = entries.map((entry) => entry.id);
  const label = (tab: string) =>
    entries.find((entry) => entry.id === tab)?.label ?? tab;
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.indexOf(current);
    const next =
      event.key === "ArrowRight"
        ? tabs[(index + 1) % tabs.length]
        : event.key === "ArrowLeft"
          ? tabs[(index - 1 + tabs.length) % tabs.length]
          : undefined;
    if (!next) return;
    event.preventDefault();
    onSelect(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  return (
    <>
      <div
        role="tablist"
        aria-label={t("label")}
        onKeyDown={move}
        className="flex gap-0.5 overflow-x-auto rounded-xl bg-raised p-1"
      >
        {tabs.map((tab) => {
          // Null (uncounted) must survive: it shows a marker, not nothing.
          const badge = badges[tab] === undefined ? 0 : badges[tab];
          const shown = badge === null || badge > 0;
          return (
            <button
              key={tab}
              id={`${id}-${tab}`}
              type="button"
              role="tab"
              aria-selected={tab === current}
              aria-controls={`${id}-panel`}
              tabIndex={tab === current ? 0 : -1}
              onClick={() => onSelect(tab)}
              className={cn(
                "flex min-h-10 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                tab === current
                  ? "bg-surface text-text shadow-sm"
                  : "text-muted hover:text-text",
              )}
            >
              {label(tab)}
              {shown ? " " : null}
              {shown ? (
                <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-badge-danger-surface px-1 text-[11px] font-bold text-badge-danger">
                  <span aria-hidden>
                    {badge === null ? "?" : badge > 99 ? "99+" : badge}
                  </span>
                  <span className="sr-only">
                    {badge === null
                      ? t("badgeUncounted")
                      : t("badge", { count: badge })}
                  </span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${current}`}
        className="space-y-3"
      >
        {panel}
      </div>
    </>
  );
}
