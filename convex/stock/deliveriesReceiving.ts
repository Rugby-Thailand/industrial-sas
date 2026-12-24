/**
 * Goods that came in: they become pallets that wait for a place. What is more
 * than was ordered is kept apart, and is not stock until somebody decides.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { amountOk } from "../model/stock/amounts";
import { OWN_REASONS, REFUSED_REASONS } from "../model/stock/reasons";
import {
  dueOf,
  lotKey,
  noteKey,
  palletCount,
  splitOver,
  takesIn,
} from "../model/stock/receiving";
import { roundPieces } from "../model/stock/shipping";
import type { StockChange } from "./command";
import { openDelivery } from "./deliveriesPlanning";
import { lotChecker, makePallets, lotFor, type NewPallet } from "./lotsShared";
import { MAX_PIECES, tooLong, typed } from "./productsShared";
import { productReader, stockRules, unitOf } from "./rules";
import {
  dayOf,
  MAX_PALLETS,
  nextNumbers,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";
import { MAX_LINES } from "./shipmentsPlanning";

type KeptApart = Doc<"stockKeptApart">;
type Receipt = Doc<"stockReceipts">;
type PalletIds = Id<"finishedGoodsPallets">[];

export interface CameLine {
  readonly productId: Id<"finishedGoodsProducts">;
  /** Without the refused ones. */
  readonly pieces: number;
  readonly piecesPerPallet: number;
  readonly lot: string;
  readonly expiresOn?: string | undefined;
  readonly refused?: number | undefined;
  readonly refusedReason?: string | undefined;
}
interface ReceiveInput {
  readonly warehouseId: Id<"warehouses">;
  readonly deliveryId: Id<"stockDeliveries">;
  readonly deliveryNote?: string | undefined;
  readonly separate?: boolean | undefined;
  readonly lines: readonly CameLine[];
}

/** Wrong numbers, lots, dates or reasons, before anything is written. */
async function cameProblem(
  ctx: TenantFunctionContext,
  input: ReceiveInput,
  delivery: Doc<"stockDeliveries">,
): Promise<StockRefusal | null> {
  const { warehouseId, lines } = input;
  if (lines.length > MAX_LINES)
    return refused("TOO_MANY_PRODUCTS", { most: MAX_LINES }, "lines");
  const product = productReader(ctx, warehouseId);
  const lotProblem = lotChecker(ctx, warehouseId, dayOf(ctx));
  let some = false;
  for (const line of lines) {
    const known = await product(line.productId);
    const values = { product: known?.name ?? "—" };
    const isAmount = (value: number) =>
      amountOk(value, known?.unit ?? "", MAX_PIECES);
    if (!delivery.lines.some(({ productId }) => productId === line.productId))
      return refused("PRODUCT_NOT_IN_DELIVERY", values, "lines");
    const bad = line.refused ?? 0;
    if ([line.pieces, bad].some((value) => value !== 0 && !isAmount(value)))
      return refused("QUANTITY_INVALID", values, "lines");
    if (bad && !REFUSED_REASONS.some((code) => code === line.refusedReason))
      return refused("REFUSED_REASON_NEEDED", values, "lines");
    some ||= line.pieces > 0 || bad > 0;
    if (!line.pieces) continue;
    if (!isAmount(line.piecesPerPallet))
      return refused("PER_PALLET_INVALID", values, "lines");
    const problem = await lotProblem({ ...line, code: line.lot });
    if (problem)
      return refused(
        problem.code,
        { ...values, ...("values" in problem ? problem.values : {}) },
        "lines",
      );
  }
  return some ? null : refused("NOTHING_CHOSEN", undefined, "lines");
}

/** Was this delivery note entered before for the same supplier? */
async function noteProblem(
  ctx: TenantFunctionContext,
  input: ReceiveInput,
  supplierName: string,
) {
  const note = typed(input.deliveryNote);
  if (!note || input.separate) return null;
  const rows = await ctx.tenantDb
    .byIndex<Receipt>("stockReceipts", "by_orgId_warehouseId_noteKey", [
      { field: "warehouseId", value: input.warehouseId },
      { field: "noteKey", value: noteKey(supplierName, note) },
    ])
    .take(50, "desc");
  return rows.some(({ undoneAt }) => undoneAt === undefined)
    ? refused("NOTE_USED", { note, from: supplierName }, "deliveryNote")
    : null;
}

export async function receiveDelivery(
  ctx: TenantFunctionContext,
  input: ReceiveInput,
): Promise<StockRefusal | { change: StockChange; palletIds: PalletIds }> {
  const { warehouseId } = input;
  const found = await openDelivery(ctx, warehouseId, input.deliveryId);
  if ("written" in found) return found;
  const { delivery } = found;
  const { buildingId, supplierName, supplierId, number } = delivery;
  if (delivery.status === "REQUESTED")
    return refused("NOT_ORDERED_YET", { number });
  const problem =
    tooLong({ deliveryNote: input.deliveryNote }) ??
    (await cameProblem(ctx, input, delivery)) ??
    (await noteProblem(ctx, input, supplierName));
  if (problem) return problem;

  // A delivery may bring a product in several lots: they share what is due.
  const { overReceivePercent } = await stockRules(ctx, warehouseId);
  const room = new Map<string, number>(
    delivery.lines.map((line) => [
      line.productId,
      takesIn(dueOf(line), overReceivePercent),
    ]),
  );
  const lines = input.lines
    .filter(({ pieces, refused: bad }) => pieces || bad)
    .map((line) => {
      const free = room.get(line.productId)!;
      const good = Math.min(line.pieces, free);
      room.set(line.productId, roundPieces(free - good));
      return {
        ...line,
        good,
        extra: roundPieces(line.pieces - good),
        bad: line.refused ?? 0,
      };
    });
  const count = lines.reduce(
    (sum, line) => sum + palletCount(line.good, line.piecesPerPallet),
    0,
  );
  if (count > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS }, "lines");

  const supplier = { supplierName, ...(supplierId ? { supplierId } : {}) };
  const pallets: NewPallet[] = [];
  const apart = lines.filter(({ extra }) => extra > 0);
  const numbers = apart.length
    ? await nextNumbers(ctx, warehouseId, "KEPT_APART", apart.length)
    : [];
  for (const line of lines) {
    if (!line.pieces) continue;
    const { productId } = line;
    const lot = await lotFor(
      ctx,
      warehouseId,
      { productId, code: line.lot, expiresOn: line.expiresOn },
      supplier,
    );
    for (const pieces of splitOver(line.good, line.piecesPerPallet))
      pallets.push({
        productId,
        pieces,
        lot: lot.code,
        lotId: lot._id,
        expiresOn: lot.expiresOn,
      });
    if (line.extra)
      await ctx.tenantDb.insert("stockKeptApart", {
        warehouseId,
        buildingId,
        number: numbers.shift()!,
        status: "WAITING",
        productId,
        pieces: line.extra,
        lot: lot.code,
        ...supplier,
        reason: OWN_REASONS.extra,
        deliveryId: delivery._id,
        ...created(ctx),
      });
  }
  const palletIds = await makePallets(ctx, delivery, pallets);

  const sum = (
    of: "good" | "bad" | "extra",
    productId?: Id<"finishedGoodsProducts">,
  ) =>
    roundPieces(
      lines
        .filter((line) => !productId || line.productId === productId)
        .reduce((total, line) => total + line[of], 0),
    );
  const after = delivery.lines.map((line) => ({
    ...line,
    received: roundPieces(line.received + sum("good", line.productId)),
    refused: roundPieces(line.refused + sum("bad", line.productId)),
  }));
  const note = typed(input.deliveryNote);
  await ctx.tenantDb.insert("stockReceipts", {
    warehouseId,
    buildingId,
    deliveryId: delivery._id,
    receivedAt: Date.now(),
    receivedByUserId: ctx.tenant.actor._id,
    ...supplier,
    ...(note
      ? { deliveryNote: note, noteKey: noteKey(supplierName, note) }
      : {}),
    lines: lines.map((line) => ({
      productId: line.productId,
      lot: line.pieces ? lotKey(line.lot) : "",
      pieces: line.good,
      pallets: palletCount(line.good, line.piecesPerPallet),
      extra: line.extra,
      refused: line.bad,
      ...(line.bad ? { refusedReason: line.refusedReason! } : {}),
    })),
  });
  await ctx.tenantDb.patch("stockDeliveries", delivery._id, {
    lines: after,
    ...(after.every((line) => !dueOf(line)) ? { status: "DONE" as const } : {}),
    ...stamp(ctx),
  });
  return {
    palletIds,
    change: {
      documentId: delivery._id,
      event: {
        buildingId,
        kind: "RECEIVED",
        key: "flows.received",
        values: {
          from: supplierName,
          pallets: palletIds.length,
          pieces: sum("good"),
          apart: sum("extra"),
          refused: sum("bad"),
          unit: await unitOf(
            ctx,
            warehouseId,
            lines.map(({ productId }) => productId),
          ),
          reference: note ?? delivery.reference ?? number,
        },
        party: supplierName,
      },
    },
  };
}

/** Goods kept apart become stock, or go back to the supplier. */
export async function decideKept(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly keptId: Id<"stockKeptApart">;
    readonly keep: boolean;
    readonly piecesPerPallet?: number | undefined;
    readonly reference?: string | undefined;
  },
): Promise<StockRefusal | { change: StockChange; palletIds: PalletIds }> {
  const { warehouseId } = args;
  const kept = await rowOf<KeptApart>(
    ctx,
    "stockKeptApart",
    warehouseId,
    args.keptId,
  );
  if (!kept) return refused("KEPT_NOT_FOUND");
  if (kept.status !== "WAITING")
    return refused("DECIDED_ALREADY", { number: kept.number });
  const { productId, pieces, supplierName, supplierId, number } = kept;
  const party = supplierName ? { party: supplierName } : {};
  if (!args.keep) {
    const long = tooLong({ reference: args.reference });
    if (long) return long;
    const reference = typed(args.reference);
    await ctx.tenantDb.patch("stockKeptApart", kept._id, {
      status: "SENT_BACK",
      returnReference: reference,
      ...stamp(ctx),
    });
    return {
      palletIds: [],
      change: {
        documentId: kept._id,
        event: {
          buildingId: kept.buildingId,
          kind: "SUPPLIER_RETURN",
          key: "flows.sentBack",
          values: {
            pieces,
            unit: await unitOf(ctx, warehouseId, [productId]),
            from: supplierName,
            reference: reference ?? number,
          },
          ...party,
        },
      },
    };
  }
  const known = await productReader(ctx, warehouseId)(productId);
  const perPallet = args.piecesPerPallet ?? known?.perPallet ?? pieces;
  if (!amountOk(perPallet, known?.unit ?? "", MAX_PIECES))
    return refused(
      "PER_PALLET_INVALID",
      { product: known?.name ?? "—" },
      "piecesPerPallet",
    );
  if (palletCount(pieces, perPallet) > MAX_PALLETS)
    return refused(
      "TOO_MANY_PALLETS",
      { most: MAX_PALLETS },
      "piecesPerPallet",
    );
  const lot = await lotFor(
    ctx,
    warehouseId,
    { productId, code: kept.lot },
    { supplierName, supplierId },
  );
  const palletIds = await makePallets(
    ctx,
    kept,
    splitOver(pieces, perPallet).map((amount) => ({
      productId,
      pieces: amount,
      lot: lot.code,
      lotId: lot._id,
      expiresOn: lot.expiresOn,
    })),
  );
  await ctx.tenantDb.patch("stockKeptApart", kept._id, {
    status: "KEPT",
    ...stamp(ctx),
  });
  return {
    palletIds,
    change: {
      documentId: kept._id,
      event: {
        buildingId: kept.buildingId,
        kind: "RECEIVED",
        key: "flows.kept",
        values: {
          pieces,
          unit: known?.unit ?? "",
          pallets: palletIds.length,
          from: supplierName,
        },
        ...party,
      },
    },
  };
}
