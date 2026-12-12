import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../lib/tenantTable";

export const dashboardTables = {
  /**
   * Inventory dashboard settings, one row per warehouse
   * (`convex/model/dashboard/settings.ts`). No row means the defaults.
   */
  dashboardSettings: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      cutoffDay: v.number(),
      soonDays: v.number(),
      veryLateDays: v.number(),
      oldStockDays: v.number(),
      longerThanUsual: v.number(),
      zoneFullPct: v.number(),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
};
