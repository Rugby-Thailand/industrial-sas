/** Pallets in and out of the stock by hand: add, measure, correct, take pieces off, hold, write off, find again. */
import { v } from "convex/values";

import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { stockCommand } from "./command";
import { lotArgs } from "./handlingLots";
import { palletPage, placePage } from "./handlingPages";
import { takePiecesOff } from "./handlingPieces";
import {
  endReservation,
  foundPallet,
  measureOnPole,
  measurePallets,
  putAwayPallets,
  reserveInGroups,
} from "./handlingPlacing";
import {
  addNewPallets,
  correctPallet,
  giveUpMissing,
  holdPallets,
  takeOutPallets,
} from "./handlingStock";
import { poleHeight } from "./settingsSchema";
import { buildingArgs, ofWarehouse, warehouseArgs, writeArgs } from "./shared";

const TABLE = "finishedGoodsPallets";
const palletId = v.id("finishedGoodsPallets");
const palletIds = v.array(palletId);
const inBuilding = { ...buildingArgs, ...writeArgs };
const scanned = v.optional(v.union(v.literal("SCAN"), v.literal("MANUAL")));
const slots = v.optional(
  v.array(v.object({ column: v.number(), level: v.number() })),
);
/** With its load, in whole mm. */
const measures = {
  widthMm: v.number(),
  depthMm: v.number(),
  heightMm: v.number(),
};
const size = v.optional(v.object(measures));
const goingOut = {
  /** One of `OUT_REASONS`. */
  reason: v.string(),
  party: v.optional(v.string()),
  note: v.optional(v.string()),
};
/** What the screen showed: refuses when somebody changed the pallet since. */
const rev = v.optional(v.number());

export const putAway = mutationWithOrg({
  args: {
    ...inBuilding,
    locationId: v.id("locations"),
    palletIds,
    how: v.union(v.literal("PLACE"), v.literal("RESERVE")),
    scanned,
    slots,
    counted: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.putAway", TABLE, (inner) =>
      putAwayPallets(inner, args),
    ),
});

export const putAwayMany = mutationWithOrg({
  args: {
    ...inBuilding,
    groups: v.array(v.object({ locationId: v.id("locations"), palletIds })),
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.putAwayMany", TABLE, (inner) =>
      reserveInGroups(inner, args),
    ),
});

export const confirm = mutationWithOrg({
  args: {
    ...inBuilding,
    palletIds,
    scanned,
    counted: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.confirm", TABLE, (inner) =>
      endReservation(inner, args, "CONFIRM"),
    ),
});

export const release = mutationWithOrg({
  args: { ...inBuilding, palletIds },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.release", TABLE, (inner) =>
      endReservation(inner, args, "RELEASE"),
    ),
});

export const setSize = mutationWithOrg({
  args: { ...inBuilding, palletIds, ...measures },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.setSize", TABLE, (inner) =>
      measurePallets(inner, args),
    ),
});

/** The colour that a pallet reaches on the painted pole. */
export const setPoleHeight = mutationWithOrg({
  args: { ...inBuilding, palletId: v.id(TABLE), height: poleHeight },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.setPoleHeight", TABLE, (inner) =>
      measureOnPole(inner, args),
    ),
});

export const addPallets = mutationWithOrg({
  args: {
    ...inBuilding,
    productId: v.id("finishedGoodsProducts"),
    lot: v.optional(lotArgs),
    pieces: v.number(),
    piecesPerPallet: v.number(),
    size,
    note: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.addPallets", TABLE, (inner) =>
      addNewPallets(inner, args),
    ),
});

export const correct = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.optional(v.id("storageBuildings")),
    palletId,
    pieces: v.optional(v.number()),
    size,
    reason: v.string(),
    rev,
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: TABLE, id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.correct", TABLE, (inner) =>
      correctPallet(inner, args),
    ),
});

export const hold = mutationWithOrg({
  args: { ...inBuilding, palletIds, reason: v.string(), on: v.boolean() },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.hold", TABLE, (inner) =>
      holdPallets(inner, args),
    ),
});

export const takeOut = mutationWithOrg({
  args: { ...inBuilding, palletIds, ...goingOut },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.takeOut", TABLE, (inner) =>
      takeOutPallets(inner, args),
    ),
});

export const takePieces = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.optional(v.id("storageBuildings")),
    palletId,
    pieces: v.number(),
    /** Whose they are, when jobs share the pallet and not all of it goes. */
    jobId: v.optional(v.id("stockPackJobs")),
    to: v.union(
      v.object({ kind: v.literal("NEW"), heightMm: v.optional(v.number()) }),
      v.object({ kind: v.literal("PALLET"), palletId }),
      v.object({ kind: v.literal("OUT"), ...goingOut }),
    ),
    rev,
  },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE, id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.takePieces", TABLE, (inner) =>
      takePiecesOff(inner, args),
    ),
});

export const found = mutationWithOrg({
  args: { ...writeArgs, palletId, locationId: v.id("locations"), scanned },
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: TABLE, id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.found", TABLE, (inner) =>
      foundPallet(inner, args),
    ),
});

export const writeOffMissing = mutationWithOrg({
  args: { ...writeArgs, palletIds, reason: v.string() },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: TABLE },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(ctx, args, "stock.handling.writeOffMissing", TABLE, (inner) =>
      giveUpMissing(inner, args),
    ),
});

/** Everything the page of one pallet shows. Null: no such pallet here. */
export const pallet = queryWithOrg({
  args: { ...warehouseArgs, palletId },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: TABLE, id: (args) => args.palletId },
  warehouseId: ofWarehouse,
  handler: (ctx, args) => palletPage(ctx, args),
});

/** What the page of one place shows besides what the map has already. */
export const place = queryWithOrg({
  args: { ...warehouseArgs, locationId: v.id("locations") },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "locations", id: (args) => args.locationId },
  warehouseId: ofWarehouse,
  handler: (ctx, args) => placePage(ctx, args),
});
