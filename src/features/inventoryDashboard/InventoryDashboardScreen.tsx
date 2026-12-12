"use client";

import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { businessDate } from "../../../convex/model/finishedGoods/dailyHistory";
import type { DashboardSettingsValues } from "../../../convex/model/dashboard/settings";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { DataGate } from "@/components/system/DataGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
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
import {
  dashboardRefs,
  useAlerts,
  useCustomerChoices,
  useZones,
  type DashboardContext,
} from "./dashboardApi";
import { FilterBar } from "./FilterBar";
import { pagePeriod } from "./period";
import { useDashboardState } from "./useDashboardState";
import { WIDGET_COMPONENTS } from "./widgets/components";
import {
  DASHBOARD_TABS,
  DEFAULT_LAYOUT,
  WIDGETS,
  ZONE_FILTERS,
  defaultLayout,
  type DashboardTab,
} from "./widgets/registry";

/** The page header stays while grants, the session and the warehouse load. */
export function InventoryDashboardScreen() {
  const t = useTranslations("InventoryDashboard");
  const grants = useEffectiveGrants();
  const canRead = useCan("inventoryDashboard", "read");
  const scope = useDraftKey("inventory-dashboard");
  return (
    <>
      <PageHeader
        title={t("title")}
        summary={t("summary")}
        backFallbackHref={null}
      />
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
}: {
  readonly warehouseId: string;
  readonly scope: string;
}) {
  const settings = useQuery(dashboardRefs.settings, { warehouseId });
  return (
    <DataGate outcome={settings}>
      {(value) => (
        <Dashboard
          warehouseId={warehouseId}
          scope={scope}
          settings={value.settings}
          timezone={value.timezone}
        />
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
  timezone,
}: {
  readonly warehouseId: string;
  readonly scope: string;
  readonly settings: DashboardSettingsValues;
  readonly timezone: string;
}) {
  const t = useTranslations("InventoryDashboard");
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
  const warehouse = useZones(base, NO_FILTERS);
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
  if (warehouse.status === "loading")
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const layout = defaultLayout(ctx.hasPlacements);
  // A linked Space tab still opens, with its empty state.
  const tabs =
    state.tab && !layout.some(({ tab }) => tab === state.tab)
      ? DASHBOARD_TABS.filter(
          (tab) =>
            tab === state.tab || layout.some((entry) => entry.tab === tab),
        ).map((tab) => ({
          tab,
          widgets:
            layout.find((entry) => entry.tab === tab)?.widgets ??
            DEFAULT_LAYOUT[tab],
        }))
      : layout;
  const current = tabs.find(({ tab }) => tab === state.tab) ?? tabs[0]!;
  const badges: Partial<Record<DashboardTab, Badge>> =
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
    <div className="space-y-3">
      <Tabs
        tabs={tabs.map(({ tab }) => tab)}
        current={current.tab}
        badges={badges}
        onSelect={(tab) =>
          updateView({ tab: tab === tabs[0]!.tab ? null : tab })
        }
        panel={
          <>
            <FilterBar
              ctx={ctx}
              customers={customers}
              buildings={buildings}
              update={updateView}
            />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {current.widgets.map(({ key, size }) => {
                const Widget = WIDGET_COMPONENTS[key];
                return (
                  <Widget
                    key={key}
                    ctx={ctx}
                    size={size}
                    definition={WIDGETS[key]}
                  />
                );
              })}
            </div>
            <p className="text-xs text-muted">
              {t("settingsSummary", {
                cutoff: settings.cutoffDay,
                soon: settings.soonDays,
                old: settings.oldStockDays,
                full: settings.zoneFullPct,
              })}
            </p>
          </>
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
  tabs,
  current,
  badges,
  onSelect,
  panel,
}: {
  readonly tabs: readonly DashboardTab[];
  readonly current: DashboardTab;
  readonly badges: Partial<Record<DashboardTab, Badge>>;
  readonly onSelect: (tab: DashboardTab) => void;
  readonly panel: React.ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.tabs");
  const id = useId();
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
              {t(tab)}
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
