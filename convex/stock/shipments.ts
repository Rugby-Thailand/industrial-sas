/** Planned shipments: lines, booked pallets, loading, sending, and what was sent. */
import { v } from "convex/values";

import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { stockCommand } from "./command";
import { openPlaces } from "./places";
import { labelReader, pageArgs, todayArg, todayOf } from "./productsShared";
import { shipmentLine, shipmentParty } from "./schema";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  refused,
  warehouseArgs,
  writeArgs,
} from "./shared";
import { bringShipmentOut, sendShipment, tickPallet } from "./shipmentsLoading";
import { piecesOf, planPicks } from "./shipmentsPicking";
import {
  cancelShipment,
  fillShipment,
  lineProblem,
  plannedShipment,
  saveShipment,
} from "./shipmentsPlanning";
import {
  listSent,
  listShipments,
  readDispatch,
  readShipment,
} from "./shipmentsReading";

const palletIds = v.array(v.id("finishedGoodsPallets"));
const shipmentArgs = { ...writeArgs, shipmentId: v.id("stockShipments") };

export const list = queryWithOrg({
  args: { ...buildingArgs, ...todayArg },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args))
      ? listShipments(ctx, args, todayOf(ctx, args))
      : null,
});

export const get = queryWithOrg({
  args: {
    ...warehouseArgs,
    shipmentId: v.id("stockShipments"),
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    readShipment(ctx, args.warehouseId, args.shipmentId, todayOf(ctx, args)),
});

/** What would be booked for these lines now, and what is short. */
export const pick = queryWithOrg({
  args: {
    ...buildingArgs,
    shipmentId: v.optional(v.id("stockShipments")),
    lines: v.array(shipmentLine),
    byHand: palletIds,
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId, buildingId, shipmentId, lines, byHand } = args;
    if (!(await buildingOf(ctx, args)))
      return { error: refused("BUILDING_NOT_FOUND").error };
    const problem = await lineProblem(ctx, warehouseId, lines);
    if (problem) return { error: problem.error };
    const found =
      shipmentId && (await plannedShipment(ctx, warehouseId, shipmentId));
    if (found && "written" in found) return { error: found.error };
    const plan = await planPicks(ctx, {
      warehouseId,
      buildingId,
      shipmentId,
      today: todayOf(ctx, args),
      places: openPlaces(ctx, warehouseId),
      lines,
      byHand,
      was: found ? found.shipment : undefined,
    });
    if ("written" in plan) return { error: plan.error };
    const label = labelReader(ctx, warehouseId);
    return {
      pallets: await Promise.all(
        plan.picks.map(async (item) => ({
          id: item.palletId,
          code: item.code,
          product: await label(item.productId),
          pieces: piecesOf(item),
          onPallet: item.onPallet,
          part: item.pieces !== undefined,
          byHand: item.byHand,
        })),
      ),
      short: await Promise.all(
        plan.short.map(async ({ productId, unit, quantity }) => ({
          product: await label(productId),
          unit,
          quantity,
        })),
      ),
      /** There was more stock than one look goes through. */
      cut: plan.cut,
    };
  },
});

export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    shipmentId: v.optional(v.id("stockShipments")),
    to: v.optional(shipmentParty),
    leavesOn: v.string(),
    reference: v.optional(v.string()),
    lines: v.array(shipmentLine),
    byHand: palletIds,
    /** The person saw what is short and wants it anyway. */
    acceptShort: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockShipments" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.shipments.save", "stockShipments", (inner) =>
      saveShipment(inner, args),
    ),
});

export const cancel = mutationWithOrg({
  args: shipmentArgs,
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.shipments.cancel",
      "stockShipments",
      (inner) => cancelShipment(inner, args),
    ),
});

/** "Add what came in": books what is there now for a short shipment. */
export const fill = mutationWithOrg({
  args: shipmentArgs,
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.shipments.fill", "stockShipments", (inner) =>
      fillShipment(inner, args),
    ),
});

/** Plans moves to the waiting area. `left` pallets could not be planned. */
export const bringOut = mutationWithOrg({
  args: shipmentArgs,
  returns: v.any(),
  permissionCode: CODE.stock.movePallets,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    let left: number | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.shipments.bringOut",
      "stockShipments",
      async (inner) => {
        const result = await bringShipmentOut(inner, args);
        if ("written" in result) return result;
        left = result.left;
        return result.change;
      },
    );
    return left === undefined ? outcome : { ...outcome, left };
  },
});

export const tick = mutationWithOrg({
  args: {
    ...shipmentArgs,
    palletId: v.id("finishedGoodsPallets"),
    on: v.boolean(),
    /** How the pallet's label was confirmed. */
    scanned: v.optional(v.union(v.literal("SCAN"), v.literal("MANUAL"))),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.shipments.tick", "stockShipments", (inner) =>
      tickPallet(inner, args),
    ),
});

/** Sends all (no `palletIds`) or a part; the rest stays booked or is let go. */
export const send = mutationWithOrg({
  args: {
    ...shipmentArgs,
    palletIds,
    rest: v.union(v.literal("KEEP"), v.literal("DROP")),
    reference: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockShipments", id: (args) => args.shipmentId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    let dispatchId: string | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.shipments.send",
      "stockShipments",
      async (inner) => {
        const result = await sendShipment(inner, args);
        if ("written" in result) return result;
        dispatchId = result.dispatchId;
        return result.change;
      },
    );
    return dispatchId ? { ...outcome, dispatchId } : outcome;
  },
});

/** What left a building, newest first; days are the organisation's. */
export const sent = queryWithOrg({
  args: {
    ...buildingArgs,
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    ...pageArgs,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const { from, to, ...rest } = args;
    return listSent(ctx, {
      ...rest,
      ...(isIsoDate(from) ? { from } : {}),
      ...(isIsoDate(to) ? { to } : {}),
    });
  },
});

/** A delivery note. */
export const dispatch = queryWithOrg({
  args: { ...warehouseArgs, dispatchId: v.id("stockDispatches") },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockDispatches", id: (args) => args.dispatchId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    readDispatch(ctx, args.warehouseId, args.dispatchId),
});
