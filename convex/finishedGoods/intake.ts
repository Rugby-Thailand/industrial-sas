import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { queryWithOrg } from "../lib/tenantFunctions";
import { currentBatchUnits } from "./batches";
import { firstActiveMove, palletOf } from "./records";

const READ = "masterData.storageLayout.read";

function hasDimensions(unit: Doc<"finishedGoodsPallets">) {
  return Boolean(unit.lengthMm && unit.widthMm && unit.heightMm);
}

/** Read the current units of one authorized batch, up to the package limit. */
export const batchIntakeProgress = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    palletId: v.id("finishedGoodsPallets"),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const pallet = await palletOf(ctx, args);
    if (!pallet?.preparationBatchId) return null;
    const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
      "finishedGoodsBatches",
      pallet.preparationBatchId,
    );
    if (
      !batch ||
      batch.warehouseId !== args.warehouseId ||
      batch.productId !== pallet.productId ||
      batch.status !== "CREATED"
    )
      return null;
    const units = (await currentBatchUnits(ctx, batch._id)).filter(
      (unit) =>
        unit.warehouseId === args.warehouseId &&
        unit.productId === batch.productId,
    );
    const row = units.findIndex((unit) => unit._id === pallet._id);
    if (row === -1) return null;
    const stored = units.filter((unit) => unit.status === "STORED").length;
    const currentStored = pallet.status === "STORED";
    let next = null;
    if (currentStored && stored < units.length) {
      for (const [index, unit] of units.entries()) {
        if (
          unit.status !== "AWAITING_MEASUREMENT" &&
          unit.status !== "AWAITING_PLACEMENT" &&
          unit.status !== "RESERVED"
        )
          continue;
        if (await firstActiveMove(ctx, unit._id)) continue;
        next = {
          palletId: unit._id,
          code: unit.code,
          needsDimensions: !hasDimensions(unit),
          status: unit.status,
          row: index + 1,
        };
        break;
      }
    }
    return {
      batchId: batch._id,
      total: units.length,
      row: row + 1,
      measured: units.filter(hasDimensions).length,
      simplePacking: batch.simplePacking === true,
      stored,
      currentStored,
      next,
    };
  },
});
