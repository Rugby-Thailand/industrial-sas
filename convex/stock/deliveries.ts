/** Goods we asked for or expect, what came in, and goods kept apart. */
import { v } from "convex/values";

import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { stockCommand } from "./command";
import {
  askForAll,
  cancelDelivery,
  closeRest as closeTheRest,
  orderDelivery,
  saveDelivery,
} from "./deliveriesPlanning";
import {
  listClosed,
  listKept,
  listOpen,
  listOrders,
  readDelivery,
} from "./deliveriesReading";
import { decideKept, receiveDelivery } from "./deliveriesReceiving";
import { pageArgs, todayArg, todayOf } from "./productsShared";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  warehouseArgs,
  writeArgs,
} from "./shared";

const deliveryArgs = { ...writeArgs, deliveryId: v.id("stockDeliveries") };
const supplierArgs = { supplierId: v.optional(v.id("procurementSuppliers")) };

/** Open ones all at once; with `closed`, finished ones a page at a time. */
export const list = queryWithOrg({
  args: {
    ...buildingArgs,
    closed: v.optional(v.boolean()),
    ...pageArgs,
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    if (!(await buildingOf(ctx, args))) return null;
    const today = todayOf(ctx, args);
    return args.closed
      ? listClosed(ctx, args, today)
      : listOpen(ctx, args, today);
  },
});

export const get = queryWithOrg({
  args: {
    ...warehouseArgs,
    deliveryId: v.id("stockDeliveries"),
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockDeliveries", id: (args) => args.deliveryId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    readDelivery(ctx, args.warehouseId, args.deliveryId, todayOf(ctx, args)),
});

export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    deliveryId: v.optional(v.id("stockDeliveries")),
    /** Only asked for: somebody still has to order it. */
    asked: v.boolean(),
    supplierName: v.string(),
    ...supplierArgs,
    expectedOn: v.string(),
    reference: v.optional(v.string()),
    purchaseOrderId: v.optional(v.id("procurementOrders")),
    note: v.optional(v.string()),
    lines: v.array(
      v.object({
        productId: v.id("finishedGoodsProducts"),
        quantity: v.number(),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockDeliveries" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.deliveries.save",
      "stockDeliveries",
      (inner) => saveDelivery(inner, args),
    ),
});

/** What was asked for is ordered now. */
export const ordered = mutationWithOrg({
  args: {
    ...deliveryArgs,
    expectedOn: v.optional(v.string()),
    reference: v.optional(v.string()),
    /** For a request that did not say who it comes from. */
    supplierName: v.optional(v.string()),
    ...supplierArgs,
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockDeliveries", id: (args) => args.deliveryId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.deliveries.ordered",
      "stockDeliveries",
      (inner) => orderDelivery(inner, args),
    ),
});

export const cancel = mutationWithOrg({
  args: deliveryArgs,
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockDeliveries", id: (args) => args.deliveryId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.deliveries.cancel",
      "stockDeliveries",
      (inner) => cancelDelivery(inner, args),
    ),
});

/** The supplier will not send what is still due. */
export const closeRest = mutationWithOrg({
  args: { ...deliveryArgs, reason: v.string() },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockDeliveries", id: (args) => args.deliveryId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.deliveries.closeRest",
      "stockDeliveries",
      (inner) => closeTheRest(inner, args),
    ),
});

/** Asks for what is missing of products below their minimum. */
export const askAll = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    productIds: v.array(v.id("finishedGoodsProducts")),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockDeliveries" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    let deliveryIds: string[] | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.deliveries.askAll",
      "stockDeliveries",
      async (inner) => {
        const result = await askForAll(inner, args);
        if ("written" in result) return result;
        deliveryIds = result.deliveryIds;
        return result.change;
      },
    );
    return deliveryIds ? { ...outcome, deliveryIds } : outcome;
  },
});

/** Goods came. `palletIds` are the new pallets, waiting for a place. */
export const receive = mutationWithOrg({
  args: {
    ...deliveryArgs,
    deliveryNote: v.optional(v.string()),
    /** The same delivery note is right: this is another delivery. */
    separate: v.optional(v.boolean()),
    lines: v.array(
      v.object({
        productId: v.id("finishedGoodsProducts"),
        pieces: v.number(),
        piecesPerPallet: v.number(),
        lot: v.string(),
        expiresOn: v.optional(v.string()),
        refused: v.optional(v.number()),
        refusedReason: v.optional(v.string()),
      }),
    ),
  },
  returns: v.any(),
  permissionCode: CODE.stock.handleGoods,
  target: { table: "stockDeliveries", id: (args) => args.deliveryId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    let palletIds: string[] | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.deliveries.receive",
      "stockDeliveries",
      async (inner) => {
        const result = await receiveDelivery(inner, args);
        if ("written" in result) return result;
        palletIds = result.palletIds;
        return result.change;
      },
    );
    return palletIds ? { ...outcome, palletIds } : outcome;
  },
});

export const keptApart = queryWithOrg({
  args: buildingArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    (await buildingOf(ctx, args)) ? listKept(ctx, args) : null,
});

/** Keep goods that were kept apart, or send them back. */
export const decide = mutationWithOrg({
  args: {
    ...writeArgs,
    keptId: v.id("stockKeptApart"),
    keep: v.boolean(),
    piecesPerPallet: v.optional(v.number()),
    /** The driver's or the return number. */
    reference: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockKeptApart", id: (args) => args.keptId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) => {
    let palletIds: string[] | undefined;
    const outcome = await stockCommand(
      ctx,
      args,
      "stock.deliveries.decide",
      "stockKeptApart",
      async (inner) => {
        const result = await decideKept(inner, args);
        if ("written" in result) return result;
        palletIds = result.palletIds;
        return result.change;
      },
    );
    return palletIds ? { ...outcome, palletIds } : outcome;
  },
});

/** Purchase orders to link to. Null: this person may not see them. */
export const orders = queryWithOrg({
  args: warehouseArgs,
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockDeliveries" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => listOrders(ctx, args.warehouseId),
});
