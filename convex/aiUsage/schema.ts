import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../lib/tenantTable";
import {
  feature,
  status,
  usageFields,
  metricFields,
  provider,
} from "./validators";

const dimensions = {
  feature,
  environment: v.string(),
  actorUserId: v.id("users"),
  warehouseId: v.optional(v.id("warehouses")),
  requestedModel: v.string(),
  utcDay: v.number(),
};
export const aiUsageTables = {
  aiUsageEvents: defineTable(
    tenantFields({
      ...dimensions,
      operationId: v.string(),
      attemptNo: v.number(),
      provider,
      billingAccountRef: v.string(),
      startedAt: v.number(),
      finishedAt: v.optional(v.number()),
      durationMs: v.number(),
      status,
      httpStatus: v.optional(v.number()),
      errorCode: v.optional(v.string()),
      ...usageFields,
    }),
  )
    .index("by_orgId_operationId_attemptNo", byOrg("operationId", "attemptNo"))
    .index("by_orgId_providerGenerationId", byOrg("providerGenerationId"))
    .index("by_orgId_utcDay_startedAt", byOrg("utcDay", "startedAt")),
  aiUsageOperations: defineTable(
    tenantFields({
      ...dimensions,
      operationId: v.string(),
      startedAt: v.number(),
      durationMs: v.number(),
      status,
      attemptCount: v.number(),
      knownCostUsdNano: v.number(),
      unknownAttemptCount: v.number(),
      jobScanId: v.optional(v.id("finishedGoodsJobScans")),
    }),
  )
    .index("by_orgId_operationId", byOrg("operationId"))
    .index("by_orgId_utcDay_startedAt", byOrg("utcDay", "startedAt")),
  aiUsageDailySummaries: defineTable(
    tenantFields({ ...dimensions, summaryKey: v.string(), ...metricFields }),
  )
    .index("by_orgId_summaryKey", byOrg("summaryKey"))
    .index("by_orgId_utcDay", byOrg("utcDay")),
  /**
   * Explicitly saved report views (see aiUsage/views.ts). Additive: no
   * existing row changes, and older clients never read this table.
   */
  aiUsageReportViews: defineTable(
    tenantFields({
      viewKey: v.string(),
      createdByUserId: v.id("users"),
      createdAt: v.number(),
      timezone: v.string(),
      from: v.string(),
      to: v.string(),
      feature: v.optional(feature),
      actorUserId: v.optional(v.string()),
      warehouseId: v.optional(v.string()),
      requestedModel: v.optional(v.string()),
      environment: v.optional(v.string()),
      group: v.union(
        v.literal("detail"),
        v.literal("user"),
        v.literal("warehouse"),
        v.literal("feature"),
        v.literal("model"),
      ),
      sort: v.union(v.literal("usd"), v.literal("calls")),
    }),
  )
    .index("by_orgId_viewKey", byOrg("viewKey"))
    .index("by_orgId_createdByUserId", byOrg("createdByUserId")),
  /**
   * Monotonic revisions per organization, UTC day and shard (a hash of the
   * summary key, so writes to different summary rows rarely share one),
   * advanced in the same transaction as every write to that day's operation
   * metrics or summaries (projection deltas and applied rebuilds). A missing
   * row is revision 0. A day's revision is the sum of its shards, which
   * rises with every such write; readers use it to validate a staged read.
   */
  aiUsageDayRevisions: defineTable(
    tenantFields({
      utcDay: v.number(),
      shard: v.number(),
      revision: v.number(),
    }),
  ).index("by_orgId_utcDay_shard", byOrg("utcDay", "shard")),
  aiCostSettings: defineTable(
    tenantFields({
      version: v.number(),
      effectiveAt: v.number(),
      usdThbRate: v.number(),
      feePercent: v.number(),
      source: v.string(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_version", byOrg("version")),
};
