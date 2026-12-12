/**
 * Inventory dashboard stats: daily history (`finishedGoodsDailyStats`) summed
 * over the period and the period before it. Without a customer filter it
 * reads the all-customers row per day; with one, one row per customer per
 * day. A period is at most 366 days, so a read is at most 366 rows per key.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { historyStartedAt } from "../lib/dailyHistory";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { MAX_PERIOD_DAYS, type DateRange } from "../model/dashboard/period";
import {
  DAILY_STAT_FIELDS,
  businessDate,
  type DailyStatField,
} from "../model/finishedGoods/dailyHistory";
import {
  dashboardPeriodInput,
  periodArgs,
  refused,
  rowsUpTo,
  unappliedFilters,
} from "./shared";

type Stats = Doc<"finishedGoodsDailyStats">;
type Counts = Partial<Record<DailyStatField, number>>;
const PALLET_FIELDS: readonly DailyStatField[] = ["palletsIn", "palletsOut"];

/** One key's rows in the range: the all-customers row, or one customer's. */
function statsRows(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers"> | undefined,
  range: DateRange,
) {
  return rowsUpTo(
    ctx.tenantDb.byIndex<Stats>(
      "finishedGoodsDailyStats",
      "by_orgId_warehouseId_customerId_businessDate",
      [
        { field: "warehouseId", value: warehouseId },
        customerId === undefined
          ? { field: "customerId", value: undefined, missing: true }
          : { field: "customerId", value: customerId },
      ],
      {
        field: "businessDate",
        lower: { value: range.from, inclusive: true },
        upper: { value: range.to, inclusive: true },
      },
    ),
    MAX_PERIOD_DAYS,
  );
}

export const range = queryWithOrg({
  args: periodArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsDailyStats" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardPeriodInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, period, filters, timezone } = input;
    const startedAt = await historyStartedAt(ctx.tenantDb);
    const historyStartedOn =
      startedAt === null ? null : businessDate(timezone, startedAt);
    const customers = [...new Set(filters.customerIds ?? [])];
    const keys = customers.length ? customers : [undefined];
    // Pallets are not linked to customers: a customer view reports none.
    const fields = customers.length
      ? DAILY_STAT_FIELDS.filter((field) => !PALLET_FIELDS.includes(field))
      : DAILY_STAT_FIELDS;

    /** Rows dated before history began were never counted, so none are read. */
    const read = async (dates: DateRange) => {
      if (historyStartedOn === null || dates.to < historyStartedOn) return [];
      const from =
        dates.from < historyStartedOn ? historyStartedOn : dates.from;
      const parts = await Promise.all(
        keys.map((key) =>
          statsRows(ctx, warehouseId, key, { from, to: dates.to }),
        ),
      );
      return parts.some((part) => part === null)
        ? null
        : parts.flatMap((part) => part!);
    };
    const [current, previous] = await Promise.all([
      read(period),
      read(period.prev),
    ]);
    if (current === null || previous === null)
      return refused("RANGE_TOO_LARGE");

    const add = (into: Counts, row: Stats) => {
      for (const field of fields) into[field] = (into[field] ?? 0) + row[field];
      return into;
    };
    const zero = (): Counts =>
      Object.fromEntries(fields.map((field) => [field, 0]));
    const byDay = new Map<string, Counts>();
    for (const row of current)
      byDay.set(
        row.businessDate,
        add(byDay.get(row.businessDate) ?? zero(), row),
      );
    return {
      ok: true as const,
      historyStartedOn,
      period: {
        from: period.from,
        to: period.to,
        ongoing: period.ongoing,
        days: period.days,
      },
      prev: period.prev,
      palletCounts: customers.length === 0,
      // History is kept per customer only.
      unappliedFilters: unappliedFilters(filters, ["customerIds"]),
      totals: current.reduce(add, zero()),
      prevTotals: previous.reduce(add, zero()),
      days: [...byDay]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([date, counts]) => ({ date, ...counts })),
    };
  },
});
