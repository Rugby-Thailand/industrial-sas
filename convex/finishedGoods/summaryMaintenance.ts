import { CODE } from "../model/authorization/featureRegistry";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import { mutationWithOrg } from "../lib/tenantFunctions";
import { backfillProductSummaries } from "../lib/finishedGoodsSummary";

/** Managers can resume an interrupted projection backfill one bounded batch at a time. */
export const prepare = mutationWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: CODE.finishedGoodsOperations.update,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const result = await backfillProductSummaries(
      ctx.tenantDb,
      args.warehouseId,
    );
    if (result.ready)
      await ctx.scheduler?.runAfter(
        0,
        internal.finishedGoods.totalsBackfill.run,
        { warehouseId: args.warehouseId, ifNeeded: true },
      );
    return result;
  },
});
