/**
 * The morning summary: who wants it, and what it says today. Nothing is sent
 * yet: there is no schedule and no mail or LINE call.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { morningOf } from "../model/stock/reporting";
import { stockCommand } from "./command";
import {
  buildingArgs,
  buildingOf,
  dayOf,
  ofWarehouse,
  refused,
  writeArgs,
} from "./shared";
import { morningFacts } from "./summaryFacts";

type Subscription = Doc<"stockSummarySubscriptions">;
const DEFAULT_TIME = "08:00";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const subscriptionOf = (ctx: TenantFunctionContext, buildingId: string) =>
  ctx.tenantDb
    .byIndex<Subscription>(
      "stockSummarySubscriptions",
      "by_orgId_buildingId_userId",
      [
        { field: "buildingId", value: buildingId },
        { field: "userId", value: ctx.tenant.actor._id },
      ],
    )
    .unique();

/** What this person chose for this building. Neither way: not sent. */
export const mine = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSummarySubscriptions" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const row = await subscriptionOf(ctx, args.buildingId);
    return {
      time: row?.time ?? DEFAULT_TIME,
      line: row?.line ?? false,
      email: row?.email ?? false,
    };
  },
});

export const subscribe = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    /** HH:MM in the organisation's time. */
    time: v.string(),
    line: v.boolean(),
    email: v.boolean(),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSummarySubscriptions" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.summary.subscribe",
      "stockSummarySubscriptions",
      async (ctx) => {
        if (!(await buildingOf(ctx, args)))
          return refused("BUILDING_NOT_FOUND");
        if (!TIME.test(args.time))
          return refused("TIME_INVALID", undefined, "time");
        const { warehouseId, buildingId, time, line, email } = args;
        const row = await subscriptionOf(ctx, buildingId);
        const choice = { time, line, email };
        if (row) {
          await ctx.tenantDb.patch("stockSummarySubscriptions", row._id, {
            ...choice,
            ...stamp(ctx),
          });
          return { documentId: row._id };
        }
        const documentId = await ctx.tenantDb.insert(
          "stockSummarySubscriptions",
          {
            warehouseId,
            buildingId,
            userId: ctx.tenant.actor._id,
            ...choice,
            ...created(ctx),
          },
        );
        return { documentId };
      },
    ),
});

/** What the summary would say now. No lines: it would not be sent. */
export const preview = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockSummarySubscriptions" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const building = await buildingOf(ctx, args);
    if (!building) return null;
    const { more, ...facts } = await morningFacts(ctx, args);
    return {
      building: building.name,
      day: dayOf(ctx),
      lines: morningOf(facts),
      more,
    };
  },
});
