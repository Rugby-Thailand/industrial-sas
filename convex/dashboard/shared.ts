/**
 * Inputs every inventory dashboard read shares: the warehouse, the caller's
 * business date, the filters and (for period widgets) the period, plus the
 * warehouse settings and bounded-read helpers. Registers no functions.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { batchFormat } from "../lib/inventorySchemaValidators";
import {
  TenantDbError,
  type TenantIndexReader,
  type TenantOwnedDocument,
} from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  resolvePeriod,
  type PeriodProblem,
  type ResolvedPeriod,
} from "../model/dashboard/period";
import {
  DASHBOARD_SETTING_FIELDS,
  DEFAULT_DASHBOARD_SETTINGS,
  type DashboardSettingsValues,
} from "../model/dashboard/settings";
import { isIsoDate } from "../model/hr/calendar";

/** Most values one filter may hold. */
export const MAX_FILTER_VALUES = 20;

export const dashboardFilters = v.object({
  customerIds: v.optional(v.array(v.id("customers"))),
  buildingIds: v.optional(v.array(v.id("storageBuildings"))),
  storageFormats: v.optional(v.array(batchFormat)),
  /** Only jobs past their delivery date. */
  lateOnly: v.optional(v.boolean()),
});
export type DashboardFilters = Infer<typeof dashboardFilters>;
type FilterName = keyof DashboardFilters;
const FILTER_NAMES: readonly FilterName[] = [
  "customerIds",
  "buildingIds",
  "storageFormats",
  "lateOnly",
];

/** The active filters a widget cannot apply, so the page can say so. */
export const unappliedFilters = (
  filters: DashboardFilters,
  applies: readonly FilterName[],
) =>
  FILTER_NAMES.filter((name) => {
    const value = filters[name];
    const active = Array.isArray(value) ? value.length > 0 : value === true;
    return active && !applies.includes(name);
  });

export const dashboardPeriod = v.union(
  v.object({ mode: v.literal("month"), year: v.number(), month: v.number() }),
  v.object({ mode: v.literal("cycle"), year: v.number(), month: v.number() }),
  v.object({ mode: v.literal("custom"), from: v.string(), to: v.string() }),
);

/** Live widgets: their answer is "now", whatever period the page shows. */
export const liveArgs = {
  warehouseId: v.id("warehouses"),
  /**
   * Today's business date in the organisation timezone, from the caller's
   * clock (`businessDate(settings.timezone, Date.now())`): queries never read
   * the wall clock, and the subscription changes only once a day.
   */
  today: v.string(),
  filters: v.optional(dashboardFilters),
};
export const periodArgs = { ...liveArgs, period: dashboardPeriod };

export type DashboardRefusal =
  PeriodProblem | "DATE_INVALID" | "FILTER_TOO_LARGE" | "TOO_MANY_ROWS";
export const refused = (code: DashboardRefusal) => ({
  ok: false as const,
  code,
});

export interface DashboardInput {
  readonly ok: true;
  readonly warehouseId: Id<"warehouses">;
  readonly today: string;
  readonly filters: DashboardFilters;
  readonly settings: DashboardSettingsValues;
  readonly timezone: string;
}

export async function dashboardSettingsRow(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) {
  return ctx.tenantDb
    .byIndex<Doc<"dashboardSettings">>(
      "dashboardSettings",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: warehouseId }],
    )
    .unique();
}

export function settingsValues(
  row: Doc<"dashboardSettings"> | null,
): DashboardSettingsValues {
  if (!row) return DEFAULT_DASHBOARD_SETTINGS;
  return Object.fromEntries(
    DASHBOARD_SETTING_FIELDS.map((field) => [field, row[field]]),
  ) as unknown as DashboardSettingsValues;
}

/** Checks the shared arguments and reads the warehouse settings. */
export async function dashboardInput(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly today: string;
    readonly filters?: DashboardFilters | undefined;
  },
): Promise<DashboardInput | ReturnType<typeof refused>> {
  if (!isIsoDate(args.today)) return refused("DATE_INVALID");
  const filters = args.filters ?? {};
  const lists = [
    filters.customerIds,
    filters.buildingIds,
    filters.storageFormats,
  ];
  if (lists.some((list) => (list?.length ?? 0) > MAX_FILTER_VALUES))
    return refused("FILTER_TOO_LARGE");
  return {
    ok: true,
    warehouseId: args.warehouseId,
    today: args.today,
    filters,
    settings: settingsValues(await dashboardSettingsRow(ctx, args.warehouseId)),
    timezone: ctx.tenant.organization.settings.timezone,
  };
}

/** The shared input plus the period, resolved with the warehouse cut-off day. */
export async function dashboardPeriodInput(
  ctx: TenantFunctionContext,
  args: Parameters<typeof dashboardInput>[1] & {
    readonly period: Infer<typeof dashboardPeriod>;
  },
): Promise<
  (DashboardInput & { period: ResolvedPeriod }) | ReturnType<typeof refused>
> {
  const input = await dashboardInput(ctx, args);
  if (!input.ok) return input;
  const period = resolvePeriod(
    args.period,
    input.settings.cutoffDay,
    input.today,
  );
  return period.ok ? { ...input, period: period.value } : refused(period.error);
}

/** Every row of a bounded range, or null when it holds more than `limit`. */
export async function rowsUpTo<Row extends TenantOwnedDocument>(
  reader: TenantIndexReader<Row>,
  limit: number,
): Promise<readonly Row[] | null> {
  try {
    return await reader.all(limit);
  } catch (error) {
    if (error instanceof TenantDbError && error.code === "CAPACITY_DATA_LIMIT")
      return null;
    throw error;
  }
}

/** Every row of several ranges, or null when together they hold more than `limit`. */
export async function rowsOfAll<Row extends TenantOwnedDocument>(
  readers: readonly TenantIndexReader<Row>[],
  limit: number,
): Promise<Row[] | null> {
  const rows: Row[] = [];
  for (const reader of readers) {
    const part = await rowsUpTo(reader, Math.max(1, limit - rows.length));
    if (part === null || rows.length + part.length > limit) return null;
    rows.push(...part);
  }
  return rows;
}

/** Customer names for display, for at most `limit` distinct customers. */
export async function customerNames(
  ctx: TenantFunctionContext,
  ids: Iterable<Id<"customers"> | undefined>,
  limit = 100,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)]
    .filter((id): id is Id<"customers"> => id !== undefined)
    .slice(0, limit);
  const rows = await Promise.all(
    unique.map((id) => ctx.tenantDb.get<Doc<"customers">>("customers", id)),
  );
  return new Map(
    rows.flatMap((row) => (row ? [[row._id as string, row.name]] : [])),
  );
}
