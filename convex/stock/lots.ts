/** Lots: dates, supplier, cost and hold. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { CANCELLED_BLOCK, LOT_REASONS } from "../model/stock/reasons";
import { lotKey } from "../model/stock/receiving";
import { stockCommand, type StockChange } from "./command";
import { giveLot } from "./handlingLots";
import { palletsOfLot, readLot } from "./lotsReading";
import { lotByCode, lotChecker } from "./lotsShared";
import { costProblem } from "./products";
import {
  bookOf,
  roundCost,
  todayArg,
  todayOf,
  tooLong,
  typed,
} from "./productsShared";
import { stockProductRow } from "./rules";
import {
  buildingOf,
  MAX_NOTE,
  MAX_PALLETS,
  ofWarehouse,
  refused,
  rowOf,
  warehouseArgs,
  writeArgs,
  type StockRefusal,
} from "./shared";
import { backOnTruck, unbook } from "./shipmentsBooking";

type Lot = Doc<"stockLots">;
type Changed = StockRefusal | StockChange;

/** Codes one answer looks up. */
const MAX_CODES = 200;

/** The lots with these codes: a pallet only has the text of its lot. */
export const ids = queryWithOrg({
  args: { ...warehouseArgs, codes: v.array(v.string()) },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockLots" },
  warehouseId: ofWarehouse,
  handler: async (ctx, { warehouseId, codes }) => {
    const lots = await Promise.all(
      [...new Set(codes.map(lotKey))]
        .slice(0, MAX_CODES)
        .map((code) => lotByCode(ctx, warehouseId, code)),
    );
    return lots.flatMap((lot) =>
      lot ? [{ id: lot._id, code: lot.code, productId: lot.productId }] : [],
    );
  },
});

export const get = queryWithOrg({
  args: {
    ...warehouseArgs,
    lotId: v.optional(v.id("stockLots")),
    code: v.optional(v.string()),
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockLots" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => readLot(ctx, args, todayOf(ctx, args)),
});

/** Why goods cannot come in under this lot, or null. */
export const check = queryWithOrg({
  args: {
    ...warehouseArgs,
    productId: v.id("finishedGoodsProducts"),
    code: v.string(),
    expiresOn: v.optional(v.string()),
    ...todayArg,
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "stockLots" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) =>
    // A product of another warehouse says nothing about itself here.
    (await rowOf<Doc<"finishedGoodsProducts">>(
      ctx,
      "finishedGoodsProducts",
      args.warehouseId,
      args.productId,
    ))
      ? lotChecker(ctx, args.warehouseId, todayOf(ctx, args))(args)
      : null,
});

interface LotInput {
  readonly warehouseId: Id<"warehouses">;
  readonly lotId: Id<"stockLots">;
  readonly buildingId?: Id<"storageBuildings"> | undefined;
  readonly receivedOn?: string | undefined;
  readonly expiresOn?: string | undefined;
  readonly unitCost?: number | null | undefined;
  readonly supplierName?: string | undefined;
  readonly supplierLot?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * Corrects a lot. Its date is also on every pallet, in all buildings; more
 * than one change can hold are done by saving the same again (`left`).
 */
async function correctLot(
  ctx: TenantFunctionContext,
  input: LotInput,
): Promise<Changed> {
  const { warehouseId } = input;
  const lot = await rowOf<Lot>(ctx, "stockLots", warehouseId, input.lotId);
  if (!lot) return refused("LOT_NOT_FOUND");
  for (const field of ["receivedOn", "expiresOn"] as const)
    if (input[field] !== undefined && !isIsoDate(input[field]))
      return refused("DATE_INVALID", undefined, field);
  const receivedOn = input.receivedOn ?? lot.receivedOn;
  const expiresOn = input.expiresOn ?? lot.expiresOn;
  if (expiresOn !== undefined && expiresOn < receivedOn)
    return refused("DATE_BEFORE_ARRIVAL", { day: receivedOn }, "expiresOn");
  if (
    input.expiresOn !== undefined &&
    lot.expiresOn === undefined &&
    (await stockProductRow(ctx, lot.productId))?.shelfLifeDays === undefined
  )
    return refused("PRODUCT_WITHOUT_DATES", undefined, "expiresOn");
  if (input.reason && !LOT_REASONS.some((code) => code === input.reason))
    return refused("REASON_NEEDED", undefined, "reason");
  const problem =
    tooLong({
      supplierName: input.supplierName,
      supplierLot: input.supplierLot,
    }) ?? (await costProblem(ctx, input.unitCost));
  if (problem) return problem;
  const buildingId = await bookOf(ctx, warehouseId, input.buildingId);
  if (!buildingId) return refused("BUILDING_NOT_FOUND");

  const { unitCost } = input;
  const fields = {
    receivedOn,
    expiresOn,
    ...(unitCost === undefined
      ? {}
      : { unitCost: unitCost === null ? undefined : roundCost(unitCost) }),
    ...(input.supplierName === undefined
      ? {}
      : {
          supplierName: typed(input.supplierName),
          // A name typed by hand is not the linked supplier any more.
          supplierId:
            typed(input.supplierName) === lot.supplierName
              ? lot.supplierId
              : undefined,
        }),
    ...(input.supplierLot === undefined
      ? {}
      : { supplierLot: typed(input.supplierLot) }),
  };
  const same = Object.entries(fields).every(
    ([field, value]) => lot[field as keyof Lot] === value,
  );
  const all = await palletsOfLot(ctx, lot);
  if (all.more) return refused("LOT_TOO_LARGE", { lot: lot.code });
  const behind = all.items.filter(
    ({ pallet }) => pallet.expiresOn !== expiresOn,
  );
  if (same && !behind.length) return refused("NOTHING_CHANGED");
  await ctx.tenantDb.patch("stockLots", lot._id, { ...fields, ...stamp(ctx) });
  for (const { pallet } of behind.slice(0, MAX_PALLETS))
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      expiresOn,
      ...stamp(ctx),
    });
  const dated = expiresOn !== undefined && expiresOn !== lot.expiresOn;
  return {
    documentId: lot._id,
    answer: { left: Math.max(0, behind.length - MAX_PALLETS) },
    event: {
      buildingId,
      kind: "CORRECTED",
      key: dated ? "flows.lotDated" : "flows.lotCorrected",
      values: { lot: lot.code, ...(dated ? { day: expiresOn } : {}) },
      ...(input.reason ? { reason: input.reason } : {}),
    },
  };
}

/** What is left out stays as it is. A lot is the same in all buildings. */
export const save = mutationWithOrg({
  args: {
    ...writeArgs,
    lotId: v.id("stockLots"),
    /** Whose history it goes into. Without one: the first building's. */
    buildingId: v.optional(v.id("storageBuildings")),
    receivedOn: v.optional(v.string()),
    expiresOn: v.optional(v.string()),
    unitCost: v.optional(v.union(v.number(), v.null())),
    supplierName: v.optional(v.string()),
    supplierLot: v.optional(v.string()),
    /** One of `LOT_REASONS`. */
    reason: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockLots", id: (args) => args.lotId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.lots.save", "stockLots", (inner) =>
      correctLot(inner, args),
    ),
});

/** Gives pallets in stock a lot, a new one or one that is known. */
export const give = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    palletIds: v.array(v.id("finishedGoodsPallets")),
    lot: v.object({
      code: v.string(),
      /** ISO day, as printed on the label. */
      expiresOn: v.optional(v.string()),
    }),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockLots" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.lots.give", "stockLots", (inner) =>
      giveLot(inner, args),
    ),
});

async function holdLot(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly lotId: Id<"stockLots">;
    readonly buildingId: Id<"storageBuildings">;
    readonly on: boolean;
    readonly reason: string;
  },
): Promise<Changed> {
  const lot = await rowOf<Lot>(ctx, "stockLots", args.warehouseId, args.lotId);
  if (!lot) return refused("LOT_NOT_FOUND");
  if (!(await buildingOf(ctx, args))) return refused("BUILDING_NOT_FOUND");
  const reason = typed(args.reason);
  if (args.on && !reason) return refused("REASON_NEEDED", undefined, "reason");
  const long = tooLong({ reason }, MAX_NOTE);
  if (long) return long;
  const { items, more } = await palletsOfLot(ctx, lot);
  if (more) return refused("LOT_TOO_LARGE", { lot: lot.code });
  const all = items.filter(
    ({ pallet, buildingId }) =>
      buildingId === args.buildingId &&
      (pallet.holdReason === undefined) === args.on,
  );
  if (
    !args.on &&
    !reason &&
    all.some(({ pallet }) => pallet.holdReason === CANCELLED_BLOCK)
  )
    return refused("REASON_NEEDED", undefined, "reason");
  if (!all.length)
    return refused(args.on ? "NOTHING_TO_HOLD" : "NOTHING_ON_HOLD", {
      lot: lot.code,
    });
  const pallets = all.slice(0, MAX_PALLETS).map(({ pallet }) => pallet);
  // Goods on hold cannot leave, so their shipments are short by them.
  if (args.on)
    await unbook(
      ctx,
      pallets.map(({ _id }) => _id),
      undefined,
      { held: true },
    );
  for (const { _id } of pallets)
    await ctx.tenantDb.patch("finishedGoodsPallets", _id, {
      holdReason: args.on ? reason : undefined,
      ...stamp(ctx),
    });
  if (!args.on)
    await backOnTruck(
      ctx,
      pallets.map(({ _id }) => _id),
    );
  return {
    documentId: lot._id,
    answer: { left: all.length - pallets.length },
    event: {
      buildingId: args.buildingId,
      kind: "HOLD",
      key: args.on ? "flows.lotHeld" : "flows.lotReleased",
      values: { lot: lot.code, pallets: pallets.length },
      ...(reason ? { reason } : {}),
    },
  };
}

/**
 * Puts a lot on hold in one building, or ends that. A lot with more pallets
 * than one change can hold says how many are `left`: call it again for those.
 */
export const hold = mutationWithOrg({
  args: {
    ...writeArgs,
    lotId: v.id("stockLots"),
    buildingId: v.id("storageBuildings"),
    on: v.boolean(),
    reason: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "stockLots", id: (args) => args.lotId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(ctx, args, "stock.lots.hold", "stockLots", (inner) =>
      holdLot(inner, args),
    ),
});
