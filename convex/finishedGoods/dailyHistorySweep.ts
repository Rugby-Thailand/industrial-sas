/**
 * Daily at 00:05 Bangkok: carry each zone's floor use forward into the day
 * that just ended when nothing changed it that day, so "days full" counts
 * every day (`convex/lib/dailyHistory.ts`). Bounded and idempotent: one page
 * of warehouses or zones per transaction, and a zone that already has a row
 * for the day is left alone, so a repeated or overlapping run writes nothing.
 * Days before the organisation's history start are never written.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { carryZoneDayForward, historyStartedAt } from "../lib/dailyHistory";
import { createTenantDocumentAccess } from "../lib/tenantDb";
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
      const day = addDays(
        businessDate(timezones.get(warehouse.orgId), now),
        -1,
      );
      await ctx.scheduler.runAfter(
        0,
        internal.finishedGoods.dailyHistorySweep.carryForward,
        { warehouseId: warehouse._id, businessDate: day },
      );
    }
    return { scheduled: page.page.length, isDone: page.isDone };
  },
});

export const carryForward = internalMutation({
  args: {
    warehouseId: v.id("warehouses"),
    businessDate: v.string(),
    cursor: v.optional(v.string()),
  },
  returns: v.object({ written: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const warehouse: Doc<"warehouses"> | null = await ctx.db.get(
      args.warehouseId,
    );
    if (!warehouse) return { written: 0, isDone: true };
    const requestId = "daily-history-carry-forward";
    const db = createTenantDocumentAccess(
      { orgId: warehouse.orgId, requestId },
      createMutationTenantStorage(ctx, requestId),
    );
    const startedAt = await historyStartedAt(db);
    const timezone = (await ctx.db.get(warehouse.orgId))?.settings.timezone;
    if (
      startedAt === null ||
      args.businessDate < businessDate(timezone, startedAt)
    )
      return { written: 0, isDone: true };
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
