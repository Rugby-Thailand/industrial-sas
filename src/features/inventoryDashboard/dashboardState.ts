/**
 * The dashboard's link state (`?d=`): tab, filters and period, so a link can
 * be shared and Back restores the earlier view. Everything read from a link
 * is validated; anything invalid falls back to the default.
 */
import {
  MAX_PERIOD_DAYS,
  periodBounds,
  type DashboardPeriod,
} from "../../../convex/model/dashboard/period";
import { DASHBOARD_TAB_ID } from "../../../convex/model/dashboard/layout";
import { inclusiveDayCount } from "../../../convex/model/hr/calendar";
import { FILTER_NAMES, type FilterName } from "./widgets/registry";

export const STORAGE_FORMATS = ["PALLET", "BOX", "OTHER"] as const;
export type StorageFormat = (typeof STORAGE_FORMATS)[number];
/** Most values one filter may hold (the backend's `MAX_FILTER_VALUES`). */
export const MAX_FILTER_VALUES = 20;

export interface DashboardFilterState {
  readonly customerIds: readonly string[];
  readonly buildingIds: readonly string[];
  readonly storageFormats: readonly StorageFormat[];
  readonly lateOnly: boolean;
}

export interface DashboardLinkState extends DashboardFilterState {
  /**
   * A built-in tab or one of your own (`t-…`). Null, or a tab this layout
   * does not have, shows the first tab.
   */
  readonly tab: string | null;
  /** Null follows today: the month that holds it. */
  readonly period: DashboardPeriod | null;
}

export const NO_FILTERS: DashboardFilterState = {
  customerIds: [],
  buildingIds: [],
  storageFormats: [],
  lateOnly: false,
};
export const INITIAL_STATE: DashboardLinkState = {
  ...NO_FILTERS,
  tab: null,
  period: null,
};

/**
 * The shape of a Convex document ID. The backend still checks each ID and
 * drops one that is not a customer or building of the warehouse.
 */
const ID = /^[0-9a-z]{16,64}$/u;
const ids = (value: unknown) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (id): id is string => typeof id === "string" && ID.test(id),
          ),
        ),
      ].slice(0, MAX_FILTER_VALUES)
    : [];
const formats = (value: unknown) =>
  Array.isArray(value)
    ? STORAGE_FORMATS.filter((format) => value.includes(format))
    : [];

/** A period a link may carry: valid, and no longer than a dashboard read accepts. */
export function readPeriod(value: unknown): DashboardPeriod | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const period: DashboardPeriod | null =
    raw.mode === "custom" &&
    typeof raw.from === "string" &&
    typeof raw.to === "string"
      ? { mode: "custom", from: raw.from, to: raw.to }
      : (raw.mode === "month" || raw.mode === "cycle") &&
          typeof raw.year === "number" &&
          typeof raw.month === "number"
        ? { mode: raw.mode, year: raw.year, month: raw.month }
        : null;
  if (period === null) return null;
  // The cut-off day only moves a cycle's edges; any valid day checks its month.
  const bounds = periodBounds(period, 1);
  return bounds && inclusiveDayCount(bounds.from, bounds.to) <= MAX_PERIOD_DAYS
    ? period
    : null;
}

export function readDashboardState(value: unknown): DashboardLinkState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return INITIAL_STATE;
  const raw = value as Record<string, unknown>;
  return {
    tab:
      typeof raw.tab === "string" && DASHBOARD_TAB_ID.test(raw.tab)
        ? raw.tab
        : null,
    customerIds: ids(raw.customers),
    buildingIds: ids(raw.buildings),
    storageFormats: formats(raw.formats),
    lateOnly: raw.lateOnly === true,
    period: readPeriod(raw.period),
  };
}

/** The compact link value, or "" for the default view. */
export function serializeDashboardState(state: DashboardLinkState): string {
  const compact: Record<string, unknown> = {};
  if (state.tab) compact.tab = state.tab;
  if (state.customerIds.length) compact.customers = state.customerIds;
  if (state.buildingIds.length) compact.buildings = state.buildingIds;
  if (state.storageFormats.length) compact.formats = state.storageFormats;
  if (state.lateOnly) compact.lateOnly = true;
  if (state.period) compact.period = state.period;
  return Object.keys(compact).length ? JSON.stringify(compact) : "";
}

export function decodeDashboardState(encoded: string | null) {
  if (!encoded) return INITIAL_STATE;
  try {
    return readDashboardState(JSON.parse(encoded));
  } catch {
    return INITIAL_STATE;
  }
}

/** The filters that are on, in a fixed order. */
export const activeFilterNames = (filters: DashboardFilterState) =>
  FILTER_NAMES.filter((name) => {
    const value = filters[name];
    return typeof value === "boolean" ? value : value.length > 0;
  });

/** Whether a read that applies only `applies` sees every active filter. */
export const appliesEveryFilter = (
  filters: DashboardFilterState,
  applies: readonly FilterName[],
) => activeFilterNames(filters).every((name) => applies.includes(name));

export const activeFilterCount = (filters: DashboardFilterState) =>
  filters.customerIds.length +
  filters.buildingIds.length +
  filters.storageFormats.length +
  (filters.lateOnly ? 1 : 0);

export const pickFilters = (
  state: DashboardFilterState,
): DashboardFilterState => ({
  customerIds: state.customerIds,
  buildingIds: state.buildingIds,
  storageFormats: state.storageFormats,
  lateOnly: state.lateOnly,
});

/** The filters as dashboard reads take them: only the active ones. */
export function queryFilters(filters: DashboardFilterState) {
  return {
    ...(filters.customerIds.length ? { customerIds: filters.customerIds } : {}),
    ...(filters.buildingIds.length ? { buildingIds: filters.buildingIds } : {}),
    ...(filters.storageFormats.length
      ? { storageFormats: filters.storageFormats }
      : {}),
    ...(filters.lateOnly ? { lateOnly: true } : {}),
  };
}
