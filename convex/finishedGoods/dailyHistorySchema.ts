/** What the daily history keeps; `convex/lib/dailyHistory.ts` writes it. */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "../lib/tenantTable";

export const dailyHistoryTables = {
  /**
   * When daily history began for an organisation: its first history write
   * after this was deployed. Events before it were never counted, so history
   * never counts or reverses them. One row per organisation.
   */
  finishedGoodsHistoryStarts: defineTable(
    tenantFields({ startedAt: v.number() }),
  ).index("by_orgId", byOrg()),
  /**
   * Daily totals per warehouse and business date (`convex/lib/dailyHistory.ts`):
   * one row without `customerId` for all customers, plus one per customer
   * with job activity that day. No row means nothing counted that day.
   */
  finishedGoodsDailyStats: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      customerId: v.optional(v.id("customers")),
      jobsIn: v.number(),
      jobsShipped: v.number(),
      shippedOnTime: v.number(),
      shippedLate: v.number(),
      daysLateSum: v.number(),
      daysInStockSum: v.number(),
      /**
       * Pallets count on the all-customers row only (pallets are not linked
       * to customers); customer rows keep 0, so a customer filter has none.
       */
      palletsIn: v.number(),
      palletsOut: v.number(),
    }),
  )
    .index(
      "by_orgId_warehouseId_customerId_businessDate",
      byOrg("warehouseId", "customerId", "businessDate"),
    )
    /** Every customer's rows over a period (`dashboard/stats:byCustomer`). */
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    ),
  /**
   * What each job on pallets counts in `finishedGoodsDailyStats`, as it was
   * counted (`palletJobCount`): one row per job that was packed or of which
   * some left since history began. A change takes away what is written here,
   * and a backfill that runs twice finds nothing to do. Only
   * `convex/lib/dailyHistory.ts` writes it.
   */
  finishedGoodsCountedJobs: defineTable(
    tenantFields({
      jobId: v.id("stockPackJobs"),
      warehouseId: v.id("warehouses"),
      customerId: v.id("customers"),
      /** A job in on this day. */
      inOn: v.optional(v.string()),
      /** A job shipped on this day, and how long it was here then. */
      shippedOn: v.optional(v.string()),
      daysInStock: v.optional(v.number()),
      /**
       * The delivery dates its trucks were judged by (`JudgedTrucks`), the
       * oldest first: one entry for all trucks in a row with the same date.
       */
      judged: v.optional(
        v.array(v.object({ dueOn: v.string(), leftAt: v.number() })),
      ),
      /**
       * `finishedGoods/palletJobHistory:fill` counted it, and no change has
       * counted it anew since.
       */
      backfilled: v.optional(v.boolean()),
    }),
  ).index("by_orgId_jobId", byOrg("jobId")),
  /**
   * End-of-day stock per warehouse and business date, counted by the
   * midnight sweep (`convex/lib/dailyStock.ts`): one row without
   * `customerId` for all customers, plus one per customer with stock. No
   * all-customers row means that night was not counted.
   */
  finishedGoodsDailyStock: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      customerId: v.optional(v.id("customers")),
      /** Jobs in stock, and those at least the old-stock limit old then. */
      stockJobs: v.number(),
      oldStockJobs: v.number(),
    }),
  ).index(
    "by_orgId_warehouseId_customerId_businessDate",
    byOrg("warehouseId", "customerId", "businessDate"),
  ),
  /**
   * Each zone's floor use per business date: written when its occupancy
   * changes, and carried forward at midnight for zones that did not change.
   */
  storageZoneDailyOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      businessDate: v.string(),
      peakPct: v.number(),
      lastPct: v.number(),
      peakHeldCount: v.number(),
      lastHeldCount: v.number(),
    }),
  )
    .index("by_orgId_zoneId_businessDate", byOrg("zoneId", "businessDate"))
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    ),
  /**
   * Each zone's daily floor use by business month (`YYYY-MM`), written with
   * every `storageZoneDailyOccupancy` row in the same transaction
   * (`convex/lib/zoneMonthlyHistory.ts`). Slot `n` of each array is day
   * `n + 1`, null where the zone has no daily row. Full days are counted at
   * read time against the warehouse's current `zoneFullPct`
   * (`convex/model/finishedGoods/zoneMonths.ts`).
   */
  storageZoneMonthlyOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      month: v.string(),
      peakPcts: v.array(v.union(v.number(), v.null())),
      lastPcts: v.array(v.union(v.number(), v.null())),
    }),
  )
    // Readers take one range per active zone, so archived zones cost nothing.
    .index("by_orgId_zoneId_month", byOrg("zoneId", "month")),
};
