/**
 * What arrived at the customers of a truck. A person with a login says it, on
 * the floor or in the office; the rules are in `arrivalsWriting`.
 */
import { v } from "convex/values";

import { command } from "../finishedGoods";
import { jobPieces } from "../lib/inventorySchemaValidators";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { sayArrived, takeArrivalBack } from "./arrivalsWriting";
import { stockCommand, type StockOutcome } from "./command";
import { readOnce } from "./readOnce";
import { sendingOnTheRoad, truckOnTheRoad } from "./roadReading";
import { ofWarehouse, warehouseArgs, writeArgs } from "./shared";

const TABLE = "stockDispatches";
const dispatchArgs = { ...writeArgs, dispatchId: v.id(TABLE) };

/** The customers of one truck. */
export const truck = queryWithOrg({
  // The truck comes from an address.
  args: { ...warehouseArgs, shipmentId: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => truckOnTheRoad(ctx, args),
});

/** What one customer should get of a truck. */
export const sending = queryWithOrg({
  // It comes from an address too.
  args: { ...warehouseArgs, dispatchId: v.string() },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => sendingOnTheRoad(ctx, args),
});

/** All of it arrived at this customer, but for the pallets in `notAll`. */
export const confirm = mutationWithOrg({
  args: {
    ...dispatchArgs,
    notAll: v.array(
      v.object({
        palletId: v.id("finishedGoodsPallets"),
        /** Pieces that the customer has of it. */
        arrived: v.number(),
        /** The same of each job, when several share it. */
        jobs: v.optional(jobPieces),
        /** The others came back on the truck. One of `RETURN_REASONS`. */
        back: v.optional(v.string()),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.arrivals.confirm", TABLE, (inner) =>
      sayArrived(inner, args),
    ),
});

/** Nobody said it after all, and what came back is out again. */
export const takeBack = mutationWithOrg({
  args: dispatchArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    command(ctx, args, "stock.arrivals.takeBack", TABLE, () =>
      takeArrivalBack({ ...ctx, tenantDb: readOnce(ctx.tenantDb) }, args),
    ),
});
