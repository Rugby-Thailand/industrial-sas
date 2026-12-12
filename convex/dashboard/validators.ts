/**
 * Value validators the dashboard's tables and functions share. Imports only
 * validators, so `schema.ts` can use them without loading function code.
 */
import { v } from "convex/values";
import { batchFormat } from "../lib/inventorySchemaValidators";

/**
 * Customer and building IDs arrive as plain strings: a shared or remembered
 * link may hold one that is malformed, from another table or deleted, and
 * the read drops it rather than failing argument validation.
 */
export const dashboardFilters = v.object({
  customerIds: v.optional(v.array(v.string())),
  buildingIds: v.optional(v.array(v.string())),
  storageFormats: v.optional(v.array(batchFormat)),
  /** Only jobs past their delivery date. */
  lateOnly: v.optional(v.boolean()),
});

export const dashboardPeriod = v.union(
  v.object({ mode: v.literal("month"), year: v.number(), month: v.number() }),
  v.object({ mode: v.literal("cycle"), year: v.number(), month: v.number() }),
  v.object({ mode: v.literal("custom"), from: v.string(), to: v.string() }),
);

/**
 * A layout's tabs (`convex/model/dashboard/layout.ts`). Widget keys are plain
 * strings: the registry may gain or retire widgets without a schema change,
 * and saves check keys against the shared list.
 */
export const dashboardLayoutTabs = v.array(
  v.object({
    id: v.string(),
    name: v.optional(v.string()),
    hidden: v.boolean(),
    widgets: v.array(
      v.object({
        key: v.string(),
        size: v.union(v.literal("half"), v.literal("full")),
      }),
    ),
  }),
);
