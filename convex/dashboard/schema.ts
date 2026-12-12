import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  dashboardFilters,
  dashboardLayoutTabs,
  dashboardPeriod,
} from "./validators";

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

  /**
   * One person's dashboard arrangement in one warehouse
   * (`convex/model/dashboard/layout.ts`). No `tabs` follows the warehouse
   * default; the row stays so its version keeps counting.
   */
  dashboardLayouts: defineTable(
    tenantFields({
      userId: v.id("users"),
      warehouseId: v.id("warehouses"),
      tabs: v.optional(dashboardLayoutTabs),
      version: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_userId_warehouseId", byOrg("userId", "warehouseId")),

  /**
   * The arrangement a warehouse starts everyone on, set with Configure. No
   * `tabs` (or no row) uses the registry default. There are no per-role
   * defaults: people can hold several roles.
   */
  dashboardDefaultLayouts: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      tabs: v.optional(dashboardLayoutTabs),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),

  /**
   * A named set of filters and period. Your own views are `shared: false`;
   * shared views show to everyone in the warehouse and need Configure.
   * No `period` follows today (the month that holds it).
   */
  dashboardViews: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      shared: v.boolean(),
      ownerUserId: v.id("users"),
      name: v.string(),
      filters: dashboardFilters,
      period: v.optional(dashboardPeriod),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  ).index(
    "by_orgId_warehouseId_shared_ownerUserId",
    byOrg("warehouseId", "shared", "ownerUserId"),
  ),
};
