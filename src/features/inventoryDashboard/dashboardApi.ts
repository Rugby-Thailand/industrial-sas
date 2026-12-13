"use client";

import { useQuery } from "convex/react";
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

function readState<Value>(outcome: Outcome | undefined): ReadState<Value> {
  if (outcome === undefined) return { status: "loading" };
  if (!outcome.ok) return { status: "denied", requestId: outcome.requestId };
  if (!outcome.value.ok)
    return { status: "refused", code: outcome.value.code ?? "UNKNOWN" };
  return { status: "ready", value: outcome.value as Value };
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
  readState<Ready<"alerts">>(useQuery(dashboardRefs.alerts, liveArgs(ctx)));

export const useSoon = (ctx: DashboardContext) =>
  readState<Ready<"soon">>(useQuery(dashboardRefs.soon, liveArgs(ctx)));

/**
 * Late jobs, one page of the "See all" sheet at a time. The card reads the
 * same first page (cursor null), so page 1 is one shared subscription; ten
 * rows still tell it whether there are more than the five it shows.
 */
const LATE_PAGE_SIZE = 10;

export const useLatePage = (ctx: DashboardContext, cursor: string | null) =>
  readState<Ready<"late">>(
    useQuery(dashboardRefs.late, {
      ...liveArgs(ctx),
      cursor,
      pageSize: LATE_PAGE_SIZE,
    }),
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
  readState<Ready<"aging">>(
    useQuery(dashboardRefs.aging, skip ? "skip" : liveArgs(ctx, filters)),
  );

/** Jobs in stock per customer. */
export const useByCustomer = (
  ctx: DashboardContext,
  { skip = false }: Pick<ReadOptions, "skip"> = {},
) =>
  readState<Ready<"byCustomer">>(
    useQuery(dashboardRefs.byCustomer, skip ? "skip" : liveArgs(ctx)),
  );

/**
 * Customers with jobs in stock (filter choices), by name. `selected` names
 * linked filter values and reports any the backend does not know;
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
  readState<Ready<"customers">>(
    useQuery(
      dashboardRefs.customers,
      skip
        ? "skip"
        : {
            warehouseId,
            ...(args.search ? { search: args.search } : {}),
            ...(args.selected?.length ? { selected: [...args.selected] } : {}),
            ...(args.namesOnly ? { namesOnly: true } : {}),
          },
    ),
  );

export const useZones = (
  ctx: DashboardContext,
  filters?: DashboardFilterState,
) =>
  readState<Ready<"zones">>(
    useQuery(dashboardRefs.zones, periodArgs(ctx, filters)),
  );

/** Each zone's last 30 days and each building's trend (the map and insights). */
export const useSpaceHistory = (ctx: DashboardContext) =>
  readState<Ready<"spaceHistory">>(
    useQuery(dashboardRefs.spaceHistory, liveArgs(ctx)),
  );

/** Stacking height and storage conditions of registered pallets. */
export const useSpaceFit = (ctx: DashboardContext) =>
  readState<Ready<"spaceFit">>(useQuery(dashboardRefs.spaceFit, liveArgs(ctx)));

/** One zone's detail sheet; `zoneId` is null (nothing is read) once the sheet has closed. */
export const useSpaceZone = (ctx: DashboardContext, zoneId: string | null) =>
  readState<Ready<"spaceZone">>(
    useQuery(
      dashboardRefs.spaceZone,
      zoneId === null ? "skip" : { ...liveArgs(ctx), zoneId },
    ),
  );

/** Daily history over the period. */
export const useStats = (
  ctx: DashboardContext,
  { filters, skip = false }: ReadOptions = {},
) =>
  readState<Ready<"stats">>(
    useQuery(dashboardRefs.stats, skip ? "skip" : periodArgs(ctx, filters)),
  );

/** Days in stock and on-time counts per customer over the period. */
export const useStatsByCustomer = (ctx: DashboardContext) =>
  readState<Ready<"statsByCustomer">>(
    useQuery(dashboardRefs.statsByCustomer, periodArgs(ctx)),
  );

/** Readable dates, matched locations, AI reads and measured pallets, now. */
export const useQuality = (ctx: DashboardContext) =>
  readState<Ready<"quality">>(useQuery(dashboardRefs.quality, liveArgs(ctx)));
