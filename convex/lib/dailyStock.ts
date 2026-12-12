/**
 * End-of-day stock for the dashboard's old-stock share over time. The
 * midnight sweep (`convex/finishedGoods/dailyHistorySweep.ts`) counts each
 * warehouse's jobs in stock a page at a time and writes the totals into the
 * day's stats rows (`finishedGoodsDailyStats.stockJobs` / `oldStockJobs`):
 * always the all-customers row, and a row for each customer with stock.
 *
 * The all-customers row having `stockJobs` marks the day as recorded, so a
 * repeated sweep writes nothing. Jobs are counted as they stand when the
 * sweep runs, just after midnight; the old-stock limit is the warehouse's
 * setting at that moment.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { DEFAULT_DASHBOARD_SETTINGS } from "../model/dashboard/settings";
import {
  oldStockBefore,
  tallyStock,
  zeroCounts,
  type StockCounts,
} from "../model/finishedGoods/dailyHistory";
import { statsRow } from "./dailyHistory";
import type { TenantDocumentAccess } from "./tenantDb";

const STATS = "finishedGoodsDailyStats";
/** Jobs one sweep transaction reads (about 2 MB of job scans). */
export const STOCK_PAGE_SIZE = 500;

/** A running tally between pages: one entry per customer, "" for all. */
export type StockTally = { key: string } & StockCounts;

/** Whether the sweep already recorded the warehouse's stock for `date`. */
export async function stockRecorded(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  date: string,
) {
  const row = await statsRow(db, warehouseId, date, undefined);
  return row?.stockJobs !== undefined;
}

/** When a scan counts as old stock on `date`, by the warehouse's limit now. */
export async function oldStockCutoff(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  timezone: string | undefined,
  date: string,
) {
  const settings = await db
    .byIndex<Doc<"dashboardSettings">>(
      "dashboardSettings",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: warehouseId }],
    )
    .unique();
  const days =
    settings?.oldStockDays ?? DEFAULT_DASHBOARD_SETTINGS.oldStockDays;
  return oldStockBefore(timezone, date, days);
}

/** Count one page (`limit` jobs) of the warehouse's jobs in stock into `tally`. */
export async function countStockPage(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  oldBefore: number,
  tally: readonly StockTally[],
  page: { readonly cursor: string | undefined; readonly limit: number },
) {
  const rows = await db
    .byIndex<Doc<"finishedGoodsJobScans">>(
      "finishedGoodsJobScans",
      "by_orgId_warehouseId_voided_shippedAt_createdAt",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "voided", value: undefined, missing: true },
        { field: "shippedAt", value: undefined, missing: true },
      ],
    )
    .page(page);
  const counts = tallyStock(
    new Map(
      tally.map(({ key, ...rest }): [string, StockCounts] => [key, rest]),
    ),
    rows.page,
    oldBefore,
  );
  return {
    tally: [...counts].map(([key, value]) => ({ key, ...value })),
    cursor: rows.continueCursor,
    isDone: rows.isDone,
  };
}

/** Write the counted stock into the day's rows. */
export async function writeStock(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  date: string,
  tally: readonly StockTally[],
) {
  const all = tally.find(({ key }) => key === "") ?? {
    key: "",
    stockJobs: 0,
    oldStockJobs: 0,
  };
  for (const { key, stockJobs, oldStockJobs } of [
    all,
    ...tally.filter(({ key }) => key !== ""),
  ]) {
    const customerId = key === "" ? undefined : key;
    const row = await statsRow(db, warehouseId, date, customerId);
    if (row) await db.patch(STATS, row._id, { stockJobs, oldStockJobs });
    else
      await db.insert(STATS, {
        warehouseId,
        businessDate: date,
        ...(customerId === undefined ? {} : { customerId }),
        ...zeroCounts(),
        stockJobs,
        oldStockJobs,
      });
  }
}
