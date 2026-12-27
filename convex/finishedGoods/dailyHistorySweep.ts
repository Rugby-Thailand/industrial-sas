/**
 * Daily at 00:05 Bangkok, for the day that just ended:
 *
 * - carry each zone's floor use forward when nothing changed it that day, so
 *   "days full" counts every day (`convex/lib/dailyHistory.ts`);
 * - record each warehouse's jobs in stock and old stock, on sheets and on
 *   pallets, for the old-stock share over time (`convex/lib/dailyStock.ts`).
 *
 * Bounded and idempotent: one page of warehouses, zones or jobs per
 * transaction; a zone with a row for the day, or a warehouse whose stock is
 * counted, is left alone, so a repeated run writes nothing (two stock counts
 * that overlap both write their totals; the later one stands). Days before
 * the organisation's history start are never written.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { carryZoneDayForward, historyStartedAt } from "../lib/dailyHistory";
import {
  STOCK_PAGE_SIZE,
  countStockPage,
  hasPalletJobs,
  stockRecorded,
  stockWindow,
  writeStock,
} from "../lib/dailyStock";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import type { ZoneOccupancySummary } from "../lib/zoneOccupancy";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { addDays } from "../model/hr/calendar";

const WAREHOUSES_PER_PAGE = 50;
/**
 * Up to four reads (three index ranges and one zone) and two writes (the
 * day row and its month row) each.
 */
const ZONES_PER_PAGE = 50;

export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ scheduled: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("warehouses")
      .paginate({ cursor: args.cursor ?? null, numItems: WAREHOUSES_PER_PAGE });
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.sweep,
        { cursor: page.continueCursor },
      );
    const now = Date.now();
    const timezones = new Map<Id<"organizations">, string | undefined>();
    for (const warehouse of page.page) {
      if (!timezones.has(warehouse.orgId))
        timezones.set(
          warehouse.orgId,
          (await ctx.db.get(warehouse.orgId))?.settings.timezone,
        );
      // The organisation's day that just ended, fixed for every page of it.
      // Assumes the cron runs just after the organisation's local midnight
      // (00:05 Bangkok); elsewhere it can pick a day that has not ended.
      const day = addDays(
        businessDate(timezones.get(warehouse.orgId), now),
        -1,
      );
      const target = { warehouseId: warehouse._id, businessDate: day };
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.carryForward,
        target,
      );
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.recordStock,
        target,
      );
    }
    return { scheduled: page.page.length, isDone: page.isDone };
  },
});

/**
 * The warehouse's tenant database and timezone, or null when there is
 * nothing to write for `date`: no warehouse, or a day before history began.
 */
async function historyDay(
  ctx: MutationCtx,
  warehouseId: Id<"warehouses">,
  date: string,
  requestId: string,
): Promise<{ db: TenantDocumentAccess; timezone?: string } | null> {
  const warehouse: Doc<"warehouses"> | null = await ctx.db.get(warehouseId);
  if (!warehouse) return null;
  const db = createTenantDocumentAccess(
    { orgId: warehouse.orgId, requestId },
    createMutationTenantStorage(ctx, requestId),
  );
  const startedAt = await historyStartedAt(db);
  const timezone = (await ctx.db.get(warehouse.orgId))?.settings.timezone;
  if (startedAt === null || date < businessDate(timezone, startedAt))
    return null;
  return { db, ...(timezone === undefined ? {} : { timezone }) };
}

export const carryForward = internalMutation({
  args: {
    warehouseId: v.id("warehouses"),
    businessDate: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.object({ written: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const day = await historyDay(
      ctx,
      args.warehouseId,
      args.businessDate,
      "daily-history-carry-forward",
    );
    if (!day) return { written: 0, isDone: true };
    const { db } = day;
    const page = await db
      .byIndex<ZoneOccupancySummary>(
        "storageZoneOccupancy",
        "by_orgId_warehouseId",
        [{ field: "warehouseId", value: args.warehouseId }],
      )
      .page({ limit: ZONES_PER_PAGE, cursor: args.cursor });
    let written = 0;
    for (const summary of page.page)
      if (await carryZoneDayForward(db, summary, args.businessDate)) written++;
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.carryForward,
        { ...args, cursor: page.continueCursor },
      );
    return { written, isDone: page.isDone };
  },
});

const stockTally = v.array(
  v.object({
    key: v.string(),
    stockJobs: v.number(),
    oldStockJobs: v.number(),
  }),
);

/**
 * Count the warehouse's jobs in stock a page at a time, carrying the tally
 * to the next page, then write it into `finishedGoodsDailyStock`.
 */
export const recordStock = internalMutation({
  args: {
    warehouseId: v.id("warehouses"),
    businessDate: v.string(),
    /** The sheets are counted; now the jobs on pallets. */
    pallets: v.optional(v.boolean()),
    cursor: v.optional(v.string()),
    tally: v.optional(stockTally),
  },
  returns: v.object({ counted: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const day = await historyDay(
      ctx,
      args.warehouseId,
      args.businessDate,
      "daily-history-record-stock",
    );
    if (!day) return { counted: 0, isDone: true };
    const { db, timezone } = day;
    const { pallets = false } = args;
    if (
      !pallets &&
      args.cursor === undefined &&
      (await stockRecorded(db, args.warehouseId, args.businessDate))
    )
      return { counted: 0, isDone: true };
    const window = await stockWindow(
      db,
      args.warehouseId,
      timezone,
      args.businessDate,
    );
    const page = await countStockPage(
      db,
      args.warehouseId,
      window,
      args.tally ?? [],
      { pallets, cursor: args.cursor, limit: STOCK_PAGE_SIZE },
    );
    const counted = page.tally.find(({ key }) => key === "")?.stockJobs ?? 0;
    const { warehouseId, businessDate: date } = args;
    const next = !page.isDone
      ? { pallets, cursor: page.cursor }
      : !pallets && (await hasPalletJobs(db, warehouseId, window))
        ? { pallets: true }
        : null;
    if (next)
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.recordStock,
        { warehouseId, businessDate: date, ...next, tally: page.tally },
      );
    else await writeStock(db, warehouseId, date, page.tally);
    return { counted, isDone: next === null };
  },
});
