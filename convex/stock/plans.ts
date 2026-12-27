/**
 * Planning trucks: the office puts jobs on a truck, in the order in which it
 * visits their customers. It is filled and leaves like every other truck, see
 * `loads`.
 */
import { v } from "convex/values";

import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { stockCommand } from "./command";
import { cancelPlan, readPlan, savePlan } from "./plansSaving";
import { jobsToPlan, planScreen } from "./plansScreen";
import { todayArg, todayOf } from "./productsShared";
import { ofWarehouse, warehouseArgs, writeArgs } from "./shared";

const TABLE = "stockShipments";
const planArgs = { ...writeArgs, shipmentId: v.id(TABLE) };
const readArgs = {
  ...warehouseArgs,
  // From the address of the page.
  shipmentId: v.optional(v.string()),
  ...todayArg,
};

export const screen = queryWithOrg({
  args: readArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => planScreen(ctx, args, todayOf(ctx, args)),
});

/** What can still go on this truck. */
export const jobs = queryWithOrg({
  args: readArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => jobsToPlan(ctx, args, todayOf(ctx, args)),
});

/** Saves what somebody just changed. The first jobs make the truck. */
export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    /** Where the truck will stand. */
    buildingId: v.id("storageBuildings"),
    shipmentId: v.optional(v.id(TABLE)),
    rev: v.optional(v.number()),
    set: v.object({
      leavesOn: v.optional(v.string()),
      sizeId: v.optional(v.string()),
      buildingId: v.optional(v.id("storageBuildings")),
      stops: v.optional(
        v.array(
          v.object({
            customerId: v.id("customers"),
            jobs: v.array(
              v.object({
                jobId: v.id("stockPackJobs"),
                pallets: v.optional(v.number()),
              }),
            ),
          }),
        ),
      ),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.plans.save", TABLE, (inner) =>
      savePlan(inner, args),
    ),
});

export const cancel = mutationWithOrg({
  args: { ...planArgs, rev: v.number() },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.plans.cancel", TABLE, (inner) =>
      cancelPlan(inner, args),
    ),
});

/** Somebody read which jobs left the truck by themselves. */
export const seen = mutationWithOrg({
  args: planArgs,
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.plans.seen", TABLE, (inner) =>
      readPlan(inner, args),
    ),
});
