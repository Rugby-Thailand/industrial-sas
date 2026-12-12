/**
 * Inventory dashboard stats from daily history (`finishedGoodsDailyStats`)
 * and nightly stock (`finishedGoodsDailyStock`):
 *
 * - `range`: the period and the period before it, summed. Without a customer
 *   filter it reads the all-customers rows per day; with one, one row per
 *   customer per day. A period is at most 366 days, so a read is at most 366
 *   rows per table and key. Nightly stock (`stockJobs`, `oldStockJobs`) sums
 *   to job-nights, whose ratio is the period's old-stock share.
 * - `byCustomer`: days in stock and on-time counts per customer. With a
 *   customer filter it reads each customer's rows; without one, every
 *   customer's rows in the period (refused above `MAX_CUSTOMER_STAT_ROWS`).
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
  STOCK_FIELDS,
  businessDate,
  type DailyStatField,
  type StockField,
} from "../model/finishedGoods/dailyHistory";
import {
  MAX_CUSTOMER_STAT_ROWS,
  customerNames,
  dashboardPeriodInput,
  periodArgs,
  refused,
  rowsUpTo,
  unappliedFilters,
} from "./shared";

type Stats = Doc<"finishedGoodsDailyStats">;
type Stock = Doc<"finishedGoodsDailyStock">;
type Field = DailyStatField | StockField;
type Counts = Partial<Record<Field, number>>;
/** A row of either daily table: both are keyed by warehouse, customer and date. */
type DayRow = { readonly businessDate: string } & Counts;
type DayTable = "finishedGoodsDailyStats" | "finishedGoodsDailyStock";
const PALLET_FIELDS: readonly Field[] = ["palletsIn", "palletsOut"];
/** Customers `byCustomer` returns, most days in stock first. */
const TOP_CUSTOMERS = 20;
const CUSTOMER_FIELDS = [
  "jobsShipped",
  "daysInStockSum",
  "shippedOnTime",
  "shippedLate",
  "daysLateSum",
] as const satisfies readonly DailyStatField[];
type CustomerCounts = Record<(typeof CUSTOMER_FIELDS)[number], number>;
const zeroCustomerCounts = (): CustomerCounts => ({
  jobsShipped: 0,
  daysInStockSum: 0,
  shippedOnTime: 0,
  shippedLate: 0,
  daysLateSum: 0,
});

/** The first business date history counted, or null before it began. */
async function historyStartedOn(ctx: TenantFunctionContext, timezone: string) {
  const startedAt = await historyStartedAt(ctx.tenantDb);
  return startedAt === null ? null : businessDate(timezone, startedAt);
}

/** The part of `dates` history counted, or null when it holds none. */
function counted(dates: DateRange, startedOn: string | null) {
  if (startedOn === null || dates.to < startedOn) return null;
  return {
    from: dates.from < startedOn ? startedOn : dates.from,
    to: dates.to,
  };
}

/** One key's rows in the range: the all-customers row, or one customer's. */
function dayRows<Row extends Stats | Stock>(
  ctx: TenantFunctionContext,
  table: DayTable,
  warehouseId: Id<"warehouses">,
  customerId: Id<"customers"> | undefined,
  range: DateRange,
) {
  return rowsUpTo(
    ctx.tenantDb.byIndex<Row>(
      table,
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

/** The first night the warehouse's stock was counted, or null before it. */
async function stockStartedOn(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) {
  const first = await ctx.tenantDb
    .byIndex<Stock>(
      "finishedGoodsDailyStock",
      "by_orgId_warehouseId_customerId_businessDate",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "customerId", value: undefined, missing: true },
      ],
    )
    .first();
  return first?.businessDate ?? null;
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
    const startedOn = await historyStartedOn(ctx, timezone);
    const customers = [...new Set(filters.customerIds ?? [])];
    const keys = customers.length ? customers : [undefined];
    // Pallets are not linked to customers: a customer view reports none.
    const fields: readonly Field[] = [
      ...(customers.length
        ? DAILY_STAT_FIELDS.filter((field) => !PALLET_FIELDS.includes(field))
        : DAILY_STAT_FIELDS),
      ...STOCK_FIELDS,
    ];

    /** Rows dated before history began were never counted, so none are read. */
    const read = async (dates: DateRange) => {
      const range = counted(dates, startedOn);
      if (!range) return [];
      const parts: (readonly DayRow[] | null)[] = await Promise.all(
        keys.flatMap((key) => [
          dayRows<Stats>(
            ctx,
            "finishedGoodsDailyStats",
            warehouseId,
            key,
            range,
          ),
          dayRows<Stock>(
            ctx,
            "finishedGoodsDailyStock",
            warehouseId,
            key,
            range,
          ),
        ]),
      );
      return parts.some((part) => part === null)
        ? null
        : parts.flatMap((part) => part!);
    };
    const [current, previous, stockFrom] = await Promise.all([
      read(period),
      read(period.prev),
      stockStartedOn(ctx, warehouseId),
    ]);
    if (current === null || previous === null)
      return refused("RANGE_TOO_LARGE");

    const add = (into: Counts, row: DayRow) => {
      for (const field of fields)
        into[field] = (into[field] ?? 0) + (row[field] ?? 0);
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
      historyStartedOn: startedOn,
      /** Nightly stock counts begin here: earlier nights have none. */
      stockStartedOn: stockFrom,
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

/**
 * Customers' rows in the range: each filtered customer's (at most one per
 * day), or every customer's, or null when those exceed the limit.
 */
async function customerRows(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  customerIds: readonly Id<"customers">[] | undefined,
  range: DateRange,
) {
  if (customerIds?.length) {
    const parts = await Promise.all(
      [...new Set(customerIds)].map((customerId) =>
        dayRows<Stats>(
          ctx,
          "finishedGoodsDailyStats",
          warehouseId,
          customerId,
          range,
        ),
      ),
    );
    return parts.some((part) => part === null)
      ? null
      : parts.flatMap((part) => part!);
  }
  return rowsUpTo(
    ctx.tenantDb.byIndex<Stats>(
      "finishedGoodsDailyStats",
      "by_orgId_warehouseId_businessDate",
      [{ field: "warehouseId", value: warehouseId }],
      {
        field: "businessDate",
        lower: { value: range.from, inclusive: true },
        upper: { value: range.to, inclusive: true },
      },
    ),
    MAX_CUSTOMER_STAT_ROWS,
  );
}

export const byCustomer = queryWithOrg({
  args: periodArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "finishedGoodsDailyStats" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardPeriodInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, period, filters, timezone } = input;
    const startedOn = await historyStartedOn(ctx, timezone);
    const range = counted(period, startedOn);
    const rows = range
      ? await customerRows(ctx, warehouseId, filters.customerIds, range)
      : [];
    // Only the period can narrow an unfiltered read.
    if (rows === null) return refused("HISTORY_TOO_LARGE");
    const sums = new Map<string, CustomerCounts>();
    for (const row of rows) {
      // The all-customers row has no customer; it is the warehouse total.
      if (!row.customerId) continue;
      const sum = sums.get(row.customerId) ?? zeroCustomerCounts();
      for (const field of CUSTOMER_FIELDS) sum[field] += row[field];
      sums.set(row.customerId, sum);
    }
    const average = (sum: CustomerCounts) =>
      sum.daysInStockSum / sum.jobsShipped;
    const shipped = [...sums]
      .filter(([, sum]) => sum.jobsShipped > 0)
      .sort(
        ([, a], [, b]) =>
          average(b) - average(a) || b.jobsShipped - a.jobsShipped,
      );
    const top = shipped.slice(0, TOP_CUSTOMERS);
    const names = await customerNames(
      ctx,
      top.map(([customerId]) => customerId as Id<"customers">),
    );
    return {
      ok: true as const,
      historyStartedOn: startedOn,
      period: { from: period.from, to: period.to },
      // History is kept per customer only.
      unappliedFilters: unappliedFilters(filters, ["customerIds"]),
      customers: top.map(([customerId, sum]) => ({
        customerId,
        name: names.get(customerId) ?? null,
        ...sum,
      })),
      /** Customers with shipments beyond the list. */
      moreCustomers: shipped.length - top.length,
    };
  },
});
