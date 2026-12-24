/**
 * End-of-day stock for the dashboard's old-stock share over time. The
 * midnight sweep (`convex/finishedGoods/dailyHistorySweep.ts`) counts each
 * warehouse's jobs in stock a page at a time and writes the totals into
 * `finishedGoodsDailyStock`: always the all-customers row, and a row for
 * each customer with stock.
 *
 * The all-customers row marks the night as counted, so a repeated sweep
 * writes nothing. Jobs scanned before the day ended count as they stand when
 * the sweep runs, just after midnight (a job shipped in those minutes is no
 * longer in stock); the old-stock limit is the warehouse's setting then.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { DEFAULT_DASHBOARD_SETTINGS } from "../model/dashboard/settings";
import {
  businessDayStart,
  oldStockBefore,
  tallyStock,
  type StockCounts,
} from "../model/finishedGoods/dailyHistory";
import { addDays } from "../model/hr/calendar";
import {
  TENANT_INDEX_MAX_PAGE_SIZE,
  type TenantDocumentAccess,
} from "./tenantDb";

const STOCK = "finishedGoodsDailyStock";
type Stock = Doc<"finishedGoodsDailyStock">;
/** Jobs one sweep transaction reads: the tenant database's page limit. */
export const STOCK_PAGE_SIZE = TENANT_INDEX_MAX_PAGE_SIZE;

/** A running tally between pages: one entry per customer, "" for all. */
export type StockTally = { key: string } & StockCounts;

/** The scans that count on a date: scanned before it ended, old before `oldBefore`. */
export interface StockWindow {
  readonly endBefore: number;
  readonly oldBefore: number;
}

/** One night's row: the all-customers row when `customerId` is undefined. */
function stockRow(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  date: string,
  customerId: Id<"customers"> | undefined,
) {
  return db
    .byIndex<Stock>(STOCK, "by_orgId_warehouseId_customerId_businessDate", [
      { field: "warehouseId", value: warehouseId },
      customerId === undefined
        ? { field: "customerId", value: undefined, missing: true }
        : { field: "customerId", value: customerId },
      { field: "businessDate", value: date },
    ])
    .unique();
}

/** Whether the sweep already counted the warehouse's stock for `date`. */
export async function stockRecorded(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  date: string,
) {
  return (await stockRow(db, warehouseId, date, undefined)) !== null;
}

/** The scans that count on `date`, by the warehouse's old-stock limit now. */
export async function stockWindow(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  timezone: string | undefined,
  date: string,
): Promise<StockWindow> {
  const settings = await db
    .byIndex<Doc<"dashboardSettings">>(
      "dashboardSettings",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: warehouseId }],
    )
    .unique();
  const days =
    settings?.oldStockDays ?? DEFAULT_DASHBOARD_SETTINGS.oldStockDays;
  return {
    endBefore: businessDayStart(timezone, addDays(date, 1)),
    oldBefore: oldStockBefore(timezone, date, days),
  };
}

/** Count one page (`limit` jobs) of the warehouse's jobs in stock into `tally`. */
export async function countStockPage(
  db: TenantDocumentAccess,
  warehouseId: Id<"warehouses">,
  window: StockWindow,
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
      {
        field: "createdAt",
        upper: { value: window.endBefore, inclusive: false },
      },
    )
    .page(page);
  const counts = tallyStock(
    new Map(
      tally.map(({ key, ...rest }): [string, StockCounts] => [key, rest]),
    ),
    rows.page,
    window.oldBefore,
  );
  return {
    tally: [...counts].map(([key, value]) => ({ key, ...value })),
    cursor: rows.continueCursor,
    isDone: rows.isDone,
  };
}

/** Write the counted stock for `date`. */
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
    const customerId = key === "" ? undefined : (key as Id<"customers">);
    const row = await stockRow(db, warehouseId, date, customerId);
    if (row) {
      if (row.stockJobs !== stockJobs || row.oldStockJobs !== oldStockJobs)
        await db.patch(STOCK, row._id, { stockJobs, oldStockJobs });
    } else
      await db.insert(STOCK, {
        warehouseId,
        businessDate: date,
        ...(customerId === undefined ? {} : { customerId }),
        stockJobs,
        oldStockJobs,
      });
  }
}
