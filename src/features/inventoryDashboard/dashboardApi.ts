"use client";

import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { api } from "../../../convex/_generated/api";
import type { DashboardSettingsValues } from "../../../convex/model/dashboard/settings";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";
import { queryFilters, type DashboardFilterState } from "./dashboardState";
import type { PagePeriod } from "./period";
import type { WidgetKey } from "./widgets/registry";

export const dashboardRefs = {
  settings: typedClientRef(api.dashboard.settings.get),
  alerts: typedClientRef(api.dashboard.alerts.summary),
  late: typedClientRef(api.dashboard.delivery.late),
  soon: typedClientRef(api.dashboard.delivery.soon),
  aging: typedClientRef(api.dashboard.stock.aging),
  byCustomer: typedClientRef(api.dashboard.stock.byCustomer),
  customers: typedClientRef(api.dashboard.stock.customers),
  zones: typedClientRef(api.dashboard.space.zones),
  spaceHistory: typedClientRef(api.dashboard.spaceInsights.history),
  spaceFit: typedClientRef(api.dashboard.spaceInsights.fit),
  spaceZone: typedClientRef(api.dashboard.spaceInsights.zone),
  stats: typedClientRef(api.dashboard.stats.range),
  layouts: typedClientRef(api.dashboard.layouts.get),
  views: typedClientRef(api.dashboard.views.list),
  statsByCustomer: typedClientRef(api.dashboard.stats.byCustomer),
  quality: typedClientRef(api.dashboard.quality.summary),
};

/** Customization saves (`./useCommand.ts`). */
export const commandRefs = {
  saveLayout: typedClientRef(api.dashboard.layouts.save),
  saveDefaultLayout: typedClientRef(api.dashboard.layouts.saveDefault),
  saveView: typedClientRef(api.dashboard.views.save),
  removeView: typedClientRef(api.dashboard.views.remove),
  saveSettings: typedClientRef(api.dashboard.settings.save),
};

type Answer<Key extends keyof typeof dashboardRefs> = RefValue<
  (typeof dashboardRefs)[Key]
>;
/** A read's successful answer, without the dashboard's own refusals. */
export type Ready<Key extends keyof typeof dashboardRefs> = Extract<
  Answer<Key>,
  { ok: true }
>;

/** What every widget knows about the page. */
export interface DashboardContext {
  readonly warehouseId: string;
  readonly today: string;
  readonly timezone: string;
  readonly filters: DashboardFilterState;
  readonly page: PagePeriod;
  readonly settings: DashboardSettingsValues;
  /** Registered pallets hold floor space somewhere in the warehouse. */
  readonly hasPlacements: boolean;
  /** The warehouse has or had jobs on pallets, which late and due count too. */
  readonly hasPalletJobs: boolean;
  /**
   * Shows another tab that holds `key`; null when no other shown tab does.
   * Only the dashboard page sets it.
   */
  readonly openWidget?: (key: WidgetKey) => (() => void) | null;
}

export type ReadState<Value> =
  | { readonly status: "loading" }
  | { readonly status: "denied"; readonly requestId: string }
  | { readonly status: "refused"; readonly code: string }
  | { readonly status: "ready"; readonly value: Value };

type Outcome =
  | {
      readonly ok: true;
      readonly value: { readonly ok: boolean; readonly code?: string };
    }
  | { readonly ok: false; readonly requestId: string };

/**
 * The dashboard reads thousands of rows per query, so it polls every five
 * minutes, catches up on return to the tab after a minute, and widgets that
 * read the same query and arguments (the alert cards) share one answer.
 */
const DASHBOARD_QUERY_OPTIONS = {
  refreshIntervalMs: 5 * 60_000,
  staleAfterMs: 60_000,
  shareResultMs: 60_000,
} as const;

function readResult<Value>(result: {
  readonly data: Outcome | undefined;
  readonly error: unknown;
}): ReadState<Value> {
  if (result.data === undefined) {
    return result.error !== undefined
      ? { status: "refused", code: "UNAVAILABLE" }
      : { status: "loading" };
  }
  if (!result.data.ok)
    return { status: "denied", requestId: result.data.requestId };
  if (!result.data.value.ok)
    return { status: "refused", code: result.data.value.code ?? "UNKNOWN" };
  return { status: "ready", value: result.data.value as Value };
}

const liveArgs = (ctx: DashboardContext, filters = ctx.filters) => ({
  warehouseId: ctx.warehouseId,
  today: ctx.today,
  filters: queryFilters(filters),
});
const periodArgs = (ctx: DashboardContext, filters = ctx.filters) => ({
  ...liveArgs(ctx, filters),
  period: ctx.page.period,
});

export const useAlerts = (ctx: DashboardContext) =>
  readResult<Ready<"alerts">>(
    usePointInTimeQuery(
      dashboardRefs.alerts,
      liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

export const useSoon = (ctx: DashboardContext) =>
  readResult<Ready<"soon">>(
    usePointInTimeQuery(
      dashboardRefs.soon,
      liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

export const useLatePage = (ctx: DashboardContext, cursor: string | null) =>
  readResult<Ready<"late">>(
    usePointInTimeQuery(
      dashboardRefs.late,
      { ...liveArgs(ctx), cursor, pageSize: 20 },
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/**
 * What a read may change: `filters` overrides the page's (the filter
 * sheet's draft); `skip` reads nothing (a folded card).
 */
interface ReadOptions {
  readonly filters?: DashboardFilterState | undefined;
  readonly skip?: boolean | undefined;
}

/** Jobs in stock by age. */
export const useAging = (
  ctx: DashboardContext,
  { filters, skip = false }: ReadOptions = {},
) =>
  readResult<Ready<"aging">>(
    usePointInTimeQuery(
      dashboardRefs.aging,
      skip ? "skip" : liveArgs(ctx, filters),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Jobs in stock per customer. */
export const useByCustomer = (
  ctx: DashboardContext,
  { skip = false }: Pick<ReadOptions, "skip"> = {},
) =>
  readResult<Ready<"byCustomer">>(
    usePointInTimeQuery(
      dashboardRefs.byCustomer,
      skip ? "skip" : liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/**
 * Customers with jobs not delivered yet (filter choices), by name. `selected`
 * names linked filter values and reports any the backend does not know;
 * `namesOnly` asks for those names alone.
 */
export const useCustomerChoices = (
  warehouseId: string,
  args: {
    readonly search?: string;
    readonly selected?: readonly string[];
    readonly namesOnly?: boolean;
  },
  skip = false,
) =>
  readResult<Ready<"customers">>(
    usePointInTimeQuery(
      dashboardRefs.customers,
      skip
        ? "skip"
        : {
            warehouseId,
            ...(args.search ? { search: args.search } : {}),
            ...(args.selected?.length ? { selected: [...args.selected] } : {}),
            ...(args.namesOnly ? { namesOnly: true } : {}),
          },
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

export const useZones = (
  ctx: DashboardContext,
  filters?: DashboardFilterState,
) =>
  readResult<Ready<"zones">>(
    usePointInTimeQuery(
      dashboardRefs.zones,
      periodArgs(ctx, filters),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Each zone's last 30 days and each building's trend (the map and insights). */
export const useSpaceHistory = (ctx: DashboardContext) =>
  readResult<Ready<"spaceHistory">>(
    usePointInTimeQuery(
      dashboardRefs.spaceHistory,
      liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Stacking height and storage conditions of registered pallets. */
export const useSpaceFit = (ctx: DashboardContext) =>
  readResult<Ready<"spaceFit">>(
    usePointInTimeQuery(
      dashboardRefs.spaceFit,
      liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** One zone's detail sheet; `zoneId` is null (nothing is read) once the sheet has closed. */
export const useSpaceZone = (ctx: DashboardContext, zoneId: string | null) =>
  readResult<Ready<"spaceZone">>(
    usePointInTimeQuery(
      dashboardRefs.spaceZone,
      zoneId === null ? "skip" : { ...liveArgs(ctx), zoneId },
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Daily history over the period. */
export const useStats = (
  ctx: DashboardContext,
  { filters, skip = false }: ReadOptions = {},
) =>
  readResult<Ready<"stats">>(
    usePointInTimeQuery(
      dashboardRefs.stats,
      skip ? "skip" : periodArgs(ctx, filters),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Days in stock and on-time counts per customer over the period. */
export const useStatsByCustomer = (ctx: DashboardContext) =>
  readResult<Ready<"statsByCustomer">>(
    usePointInTimeQuery(
      dashboardRefs.statsByCustomer,
      periodArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );

/** Readable dates, matched locations, AI reads and measured pallets, now. */
export const useQuality = (ctx: DashboardContext) =>
  readResult<Ready<"quality">>(
    usePointInTimeQuery(
      dashboardRefs.quality,
      liveArgs(ctx),
      DASHBOARD_QUERY_OPTIONS,
    ),
  );
