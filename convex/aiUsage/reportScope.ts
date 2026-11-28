/**
 * Report scope shared by the AI usage report functions: filter and range
 * arguments, row matching, the organization-local range, and a day's
 * revision. Pure helpers over the tenant context; no functions registered.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { reportRange } from "../model/aiUsage/metrics";
import { DAY_REVISION_SHARDS } from "./projection";
import { feature } from "./validators";

export const filters = {
  feature: v.optional(feature),
  actorUserId: v.optional(v.id("users")),
  warehouseId: v.optional(v.id("warehouses")),
  requestedModel: v.optional(v.string()),
  environment: v.optional(v.string()),
};
export const rangeArgs = {
  period: v.optional(v.union(v.literal("month"), v.literal("today"))),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
};
export type Dimensions = Pick<
  Doc<"aiUsageOperations">,
  "feature" | "actorUserId" | "warehouseId" | "requestedModel" | "environment"
>;
export type Filter = { [K in keyof Dimensions]?: Dimensions[K] | undefined };
export function matches(row: Dimensions, filter: Filter) {
  return (Object.keys(filter) as (keyof Dimensions)[]).every(
    (key) => filter[key] === undefined || filter[key] === row[key],
  );
}
export const filterOf = (args: Filter): Filter => ({
  feature: args.feature,
  actorUserId: args.actorUserId,
  warehouseId: args.warehouseId,
  requestedModel: args.requestedModel,
  environment: args.environment,
});
export const rangeOf = (
  ctx: TenantFunctionContext,
  args: {
    readonly period?: "month" | "today" | undefined;
    readonly from?: string | undefined;
    readonly to?: string | undefined;
  },
) =>
  reportRange(ctx.tenant.organization.settings.timezone, Date.now(), {
    ...(args.period === undefined ? {} : { period: args.period }),
    ...(args.from === undefined ? {} : { from: args.from }),
    ...(args.to === undefined ? {} : { to: args.to }),
  });

/** The day's revision: the sum of its shards, read in this transaction. */
export async function dayRevision(ctx: TenantFunctionContext, utcDay: number) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"aiUsageDayRevisions">>(
      "aiUsageDayRevisions",
      "by_orgId_utcDay_shard",
      [{ field: "utcDay", value: utcDay }],
    )
    .take(DAY_REVISION_SHARDS);
  return rows.reduce((sum, row) => sum + row.revision, 0);
}
