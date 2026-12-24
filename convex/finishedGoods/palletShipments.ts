/**
 * Shipping a pallet out of the warehouse: release the space it holds and
 * retire it as SHIPPED in one command, so zone occupancy frees up and the
 * pallet leaves stock. A batch unit also counts toward its batch's
 * `shippedQuantity` and leaves its `packages`. Jobs ship separately; pallets and jobs are not linked.
 */
import { CODE } from "../model/authorization/featureRegistry";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import type { AuditChange } from "../lib/masterDataStore";
import { leavingRefusal, shippingRefusal } from "../lib/stockGuards";
import { mutationWithOrg } from "../lib/tenantFunctions";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { currentBatchUnits, packagesOf } from "./batches";
import { command, failure, stamp } from "./commands";
import { firstActiveMove, hasHeldPlacement, palletOf } from "./records";

const OPERATE = CODE.finishedGoodsOperations.update;

export const shipPallet = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    palletId: v.id("finishedGoodsPallets"),
    expectedUpdatedAt: v.number(),
  },
  returns: v.any(),
  permissionCode: OPERATE,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (args) => args.warehouseId,
  handler: (ctx, args) =>
    command(
      ctx,
      args,
      "finishedGoods.pallet.ship",
      "finishedGoodsPallets",
      async () => {
        const pallet = await palletOf(ctx, args);
        if (!pallet) return failure("NOT_FOUND");
        if (pallet.updatedAt !== args.expectedUpdatedAt)
          return failure("STALE_REVISION");
        const [reserved, stored] = await Promise.all(
          (["RESERVED", "STORED"] as const).map((status) =>
            ctx.tenantDb
              .byIndex<Doc<"finishedGoodsPlacements">>(
                "finishedGoodsPlacements",
                "by_orgId_palletId_status",
                [
                  { field: "palletId", value: pallet._id },
                  { field: "status", value: status },
                ],
              )
              .first(),
          ),
        );
        if (pallet.status === "RESERVED" || reserved)
          return failure("RELEASE_RESERVATION_FIRST");
        if (await firstActiveMove(ctx, pallet._id))
          return failure("MOVE_ALREADY_ACTIVE");
        if (
          await hasHeldPlacement(ctx, {
            field: "supportPalletId",
            value: pallet._id,
          })
        )
          return failure("PALLET_SUPPORTING_STACK");
        const refusal =
          shippingRefusal(pallet) ??
          (stored ? await leavingRefusal(ctx, stored) : null);
        if (refusal) return failure(refusal);
        const now = Date.now();
        const status = unplacedStatus(pallet);
        if (stored)
          await ctx.tenantDb.patch("finishedGoodsPlacements", stored._id, {
            status: "RELEASED",
            ...stamp(ctx),
          });
        await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
          placementId: undefined,
          ...palletStatusPatch(status, now, pallet),
          ...palletRetirementPatch("SHIPPED", now),
          ...stamp(ctx),
        });
        // The batch keeps its total and revision; `packages` again describes
        // its live units, repacking accounts for what left, and a whole-batch
        // replacement is refused (`BATCH_SHIPPED`).
        const batch = pallet.preparationBatchId
          ? await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
              "finishedGoodsBatches",
              pallet.preparationBatchId,
            )
          : null;
        if (batch?.warehouseId === args.warehouseId)
          await ctx.tenantDb.patch("finishedGoodsBatches", batch._id, {
            shippedQuantity:
              (Math.round((batch.shippedQuantity ?? 0) * 1000) +
                Math.round(pallet.quantity * 1000)) /
              1000,
            packages: packagesOf(await currentBatchUnits(ctx, batch._id)),
            ...stamp(ctx),
          });
        const changes: AuditChange[] = [
          { field: "status", from: pallet.status, to: status },
          { field: "retirementKind", to: "SHIPPED" },
        ];
        if (stored)
          changes.push(
            { field: "placementId", from: stored._id },
            { field: "locationId", from: stored.locationId },
          );
        return { documentId: pallet._id, changes };
      },
    ),
});
