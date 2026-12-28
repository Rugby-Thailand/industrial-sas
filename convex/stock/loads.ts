/**
 * Loading a truck. Without a plan the first pallet opens it. Any phone can go
 * on with it, and "Truck leaves" sends what is on it.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { command } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { stockCommand, type StockOutcome } from "./command";
import { pageAbout } from "./historyEntries";
import { whyNotUndo } from "./historyUndo";
import { loadLeft, loadScreen, openLoads } from "./loadsReading";
import { loadOf } from "./loadsShared";
import { putOn, takeOffLoad, TRUCK_LEFT, truckLeaves } from "./loadsWriting";
import { todayArg, todayOf } from "./productsShared";
import { readOnce } from "./readOnce";
import {
  buildingArgs,
  dayOf,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
} from "./shared";
import { undoChange } from "./undoing";
import { TRUCK_TOLD_LATER } from "../model/stock/trucks";
import { trucksOf } from "./dayChecksRules";

const TABLE = "stockShipments";
const loadArgs = { ...writeArgs, shipmentId: v.id(TABLE) };
const palletIds = v.array(v.id("finishedGoodsPallets"));

/** What can go on a truck in this building, and what is on this one. */
export const screen = queryWithOrg({
  // The truck comes from the memory of the phone or an address.
  args: { ...buildingArgs, shipmentId: v.optional(v.string()), ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => loadScreen(ctx, args, todayOf(ctx, args)),
});

/** Trucks that are being filled now and those that left today. */
export const open = queryWithOrg({
  args: { ...warehouseArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => openLoads(ctx, args, todayOf(ctx, args)),
});

/** A truck that left: who got what, and what is still here for them. */
export const left = queryWithOrg({
  args: { ...warehouseArgs, shipmentId: v.string(), ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => loadLeft(ctx, args, todayOf(ctx, args)),
});

export const put = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    shipmentId: v.optional(v.id(TABLE)),
    palletIds,
    scanned: v.optional(v.boolean()),
    pieces: v.optional(v.number()),
    /** Whose they are, when several jobs have pieces on it. */
    jobId: v.optional(v.id("stockPackJobs")),
    /** What somebody was asked and said yes to. */
    anyway: v.optional(
      v.array(
        v.union(
          v.literal("SAME_COLOUR"),
          v.literal("OTHER_DAY"),
          v.literal("TOO_EARLY"),
          v.literal("ON_A_PLAN"),
        ),
      ),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.loads.put", TABLE, (inner) =>
      putOn(inner, args),
    ),
});

export const takeOff = mutationWithOrg({
  args: { ...loadArgs, palletIds },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.loads.takeOff", TABLE, (inner) =>
      takeOffLoad(inner, args),
    ),
});

export const leave = mutationWithOrg({
  args: loadArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.loads.leave", TABLE, (inner) =>
      truckLeaves(inner, args),
    ),
});

/** The changes of one truck: it leaves, comes back and leaves again. */
const MAX_BACK = 20;

/**
 * "It has not left": the truck stands there with the same pallets. Only on the
 * day it left; after that it is undone on the storage map.
 */
export const takeBack = mutationWithOrg({
  args: loadArgs,
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE, id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args): Promise<StockOutcome> =>
    command(ctx, args, "stock.loads.takeBack", TABLE, async () => {
      const own = { ...ctx, tenantDb: readOnce(ctx.tenantDb) };
      const load = await loadOf(own, args);
      if (!load) return refused("LOAD_NOT_FOUND");
      // Somebody else, or a second tap, was faster.
      if (load.status === "LOADING") return { documentId: load._id };
      if (!(await trucksOf(own, args.warehouseId)).undo)
        return refused("TRUCK_UNDO_OFF");
      const { items } = await pageAbout(own, args.warehouseId, load._id, {
        limit: MAX_BACK,
      });
      const entry = items.find(
        ({ text, undoneAt }: Doc<"stockHistory">) =>
          (text.key === TRUCK_LEFT || text.key === TRUCK_TOLD_LATER) &&
          undoneAt === undefined,
      );
      if (!entry) return refused("LOAD_NOT_FOUND");
      if (dayOf(own, entry.at) !== dayOf(own))
        return refused("TRUCK_LEFT_EARLIER", { day: dayOf(own, entry.at) });
      const problem = await whyNotUndo(own, entry);
      if (problem) return refused(problem.code);
      await undoChange(own, entry);
      return { documentId: load._id };
    }),
});
