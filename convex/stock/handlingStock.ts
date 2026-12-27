/** Whole pallets in and out of the stock by hand, on hold and corrected. */
import type { NextSign } from "../model/stock/nextSigns";
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  palletRetirementPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { sizeText } from "../model/stock/amounts";
import {
  CANCELLED_BLOCK,
  isOutReason,
  OUT_REASONS,
  type OutReason,
} from "../model/stock/reasons";
import type { BoardProduct } from "../model/stock/board";
import { isShared, type Goods } from "../model/stock/palletParts";
import { palletCount, splitOver } from "../model/stock/receiving";
import type { StockChange } from "./command";
import { checkLot, lotRow, type LotInput, type LotToUse } from "./handlingLots";
import {
  beingCounted,
  buildingWith,
  isRefusal,
  mayAlso,
  namesOf,
  onlyPallets,
  palletRows,
  palletsHere,
  piecesOk,
  sizeFields,
  sizeOk,
  tooBigFor,
  typed,
  underAnother,
  type LoadSize,
  type Pallet,
} from "./handlingPallets";
import { countedAgain, partsText, type Part } from "./palletJobs";
import { palletRowOf } from "./places";
import { productReader } from "./rules";
import { seating } from "./seating";
import {
  buildingOf,
  MAX_NOTE,
  MAX_PALLETS,
  nextPalletCodes,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";
import { bookingOf, keepBooked, mostFor, unbook } from "./shipmentsBooking";

type PalletIds = readonly Id<"finishedGoodsPallets">[];
interface InWarehouse {
  readonly warehouseId: Id<"warehouses">;
}
interface InBuilding extends InWarehouse {
  readonly buildingId: Id<"storageBuildings">;
}
type Change = Promise<StockRefusal | StockChange>;

/** What the shared pallet table says about a pallet that left this way. */
const RETIREMENT = {
  WRITTEN_OFF: "WRITTEN_OFF",
  USED: "USED",
  SUPPLIER_RETURN: "SENT_BACK",
} as const;
export const retirementOf = (reason: OutReason) =>
  RETIREMENT[OUT_REASONS[reason]];

export interface OutInput {
  readonly reason: string;
  readonly party?: string | undefined;
  readonly note?: string | undefined;
}
/** The checked reason, team or supplier, and note of goods that leave. */
export function outDetails(input: OutInput) {
  const { reason } = input;
  if (!isOutReason(reason))
    return refused("REASON_NEEDED", undefined, "reason");
  const party = typed(input.party);
  const note = typed(input.note, MAX_NOTE);
  if (input.party?.trim() && !party)
    return refused("TEXT_TOO_LONG", undefined, "party");
  if (input.note?.trim() && !note)
    return refused("TEXT_TOO_LONG", undefined, "note");
  return { reason, ...(party ? { party } : {}), note: note ?? "" };
}

/** Goods that are here but not in the system yet, as pallets that wait. */
export async function addNewPallets(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly lot?: LotInput | undefined;
    readonly pieces: number;
    readonly piecesPerPallet: number;
    readonly size?: LoadSize | undefined;
    readonly note?: string | undefined;
  },
): Change {
  const { warehouseId, buildingId, productId, pieces, piecesPerPallet } = args;
  if (!(await buildingOf(ctx, args))) return refused("BUILDING_NOT_FOUND");
  const products = productReader(ctx, warehouseId);
  const [product, row] = await Promise.all([
    products(productId),
    rowOf<Doc<"finishedGoodsProducts">>(
      ctx,
      "finishedGoodsProducts",
      warehouseId,
      productId,
    ),
  ]);
  if (!product || row?.status !== "ACTIVE")
    return refused("PRODUCT_NOT_FOUND", undefined, "productId");
  if (!piecesOk(pieces, product.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  if (!piecesOk(piecesPerPallet, product.unit))
    return refused("PIECES_INVALID", undefined, "piecesPerPallet");
  if (palletCount(pieces, piecesPerPallet) > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS }, "pieces");
  if (args.size && !sizeOk(args.size))
    return refused("SIZE_INVALID", undefined, "size");
  const note = typed(args.note, MAX_NOTE);
  if (args.note?.trim() && !note)
    return refused("TEXT_TOO_LONG", undefined, "note");
  if (
    args.lot?.unitCost !== undefined &&
    !(await mayAlso(ctx, CODE.stock.seeCosts))
  )
    return refused("NOT_ALLOWED", undefined, "unitCost");
  const lot = await checkLot(ctx, warehouseId, product, args.lot, products);
  if (lot && isRefusal(lot)) return lot;

  const ids = await insertPallets(ctx, {
    warehouseId,
    buildingId,
    productId,
    quantities: splitOver(pieces, piecesPerPallet),
    lot,
    // Without a size of their own they are as large as this product usually is.
    size: args.size ? sizeFields(args.size) : usualSize(product),
  });
  return {
    documentId: ids[0]!,
    event: {
      buildingId,
      kind: "RECEIVED",
      key: "pallets.added",
      values: {
        pallets: ids.length,
        products: 1,
        product: product.name,
        lot: lot?.code ?? "",
        note: note ?? "",
      },
    },
  };
}

/** How large a pallet of this product usually is, when that is known. */
export function usualSize({ size }: Pick<BoardProduct, "size">) {
  const [widthMm, depthMm, heightMm] = size ?? [];
  return widthMm && depthMm && heightMm
    ? sizeFields({ widthMm, depthMm, heightMm })
    : undefined;
}

/** New pallets that wait in the building, one for each quantity. */
export async function insertPallets(
  ctx: TenantFunctionContext,
  goods: InBuilding & {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly quantities: readonly number[];
    readonly lot: LotToUse | null;
    readonly size: ReturnType<typeof sizeFields> | undefined;
    /** They were just packed here, so they count as in from this moment. */
    readonly packedAt?: number;
    /**
     * They stand here for longer already, on paper, and each is for a job:
     * when each of them came.
     */
    readonly cameAt?: readonly number[];
    /** The first one is for a job, or for these. */
    readonly ofJob?: boolean;
    readonly jobs?: Part[] | undefined;
    /** The machine they still go to. */
    readonly next?: NextSign | undefined;
    /** The packing bay they were packed at. */
    readonly bay?: string | undefined;
  },
) {
  const { warehouseId, buildingId, productId, quantities, lot, size } = goods;
  const lotId = lot && (await lotRow(ctx, warehouseId, productId, lot));
  const codes = await nextPalletCodes(ctx, warehouseId, quantities.length);
  const now = Date.now();
  const ids: Id<"finishedGoodsPallets">[] = [];
  for (const [i, quantity] of quantities.entries()) {
    const came = goods.cameAt?.[i];
    ids.push(
      (await ctx.tenantDb.insert("finishedGoodsPallets", {
        warehouseId,
        productId,
        code: codes[i]!,
        quantity,
        storageFormat: "PALLET",
        ...(size
          ? {
              widthMm: size.widthMm,
              lengthMm: size.lengthMm,
              heightMm: size.heightMm,
            }
          : {}),
        ...(lot && lotId ? { lot: lot.code, lotId } : {}),
        ...(lot?.expiresOn === undefined ? {} : { expiresOn: lot.expiresOn }),
        waitingBuildingId: buildingId,
        ...(goods.packedAt === undefined ? {} : { packedAt: goods.packedAt }),
        ...(came === undefined ? {} : { packedAt: came, arrivedAt: came }),
        ...(came !== undefined || (goods.ofJob && i === 0)
          ? { ofJob: true as const }
          : {}),
        ...(goods.jobs && i === 0 ? { jobs: goods.jobs } : {}),
        ...(goods.next ? { next: goods.next } : {}),
        ...(goods.bay ? { bay: goods.bay } : {}),
        ...palletStatusPatch(unplacedStatus(size ?? {}), now),
        ...created(ctx),
      })) as Id<"finishedGoodsPallets">,
    );
  }
  return ids;
}

/** On hold: it stays where it is, but it cannot be booked or leave. */
export async function holdPallets(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly palletIds: PalletIds;
    readonly reason: string;
    readonly on: boolean;
  },
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const reason = typed(args.reason);
  if (args.on && !reason) return refused("REASON_NEEDED", undefined, "reason");
  const holdReason = args.on ? (reason ?? undefined) : undefined;
  const block = pallets.find((p) => p.holdReason === CANCELLED_BLOCK);
  if (block && !reason) return refused("REASON_NEEDED", undefined, "reason");
  // The red sign stays when somebody holds it for another reason as well.
  const changing = pallets.filter(
    (pallet) =>
      pallet.holdReason !== holdReason &&
      !(args.on && pallet.holdReason === CANCELLED_BLOCK),
  );
  if (block && !changing.length && holdReason !== CANCELLED_BLOCK)
    return refused("CANCELLED_BLOCK_STAYS", { pallet: block.code });
  if (!changing.length)
    return refused(args.on ? "ALREADY_ON_HOLD" : "NOT_ON_HOLD", {
      pallet: pallets[0]!.code,
    });
  // Nobody may load a pallet on hold, so its shipment has to know now.
  if (args.on)
    await unbook(
      ctx,
      changing.map(({ _id }) => _id),
      seats,
      { held: true },
    );
  for (const pallet of changing)
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      holdReason,
      ...stamp(ctx),
    });
  return {
    documentId: changing[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "HOLD",
      key: args.on ? "pallets.held" : "pallets.unheld",
      values: await namesOf(changing, productReader(ctx, args.warehouseId)),
      ...(reason ? { reason } : {}),
    },
  };
}

/** Whole pallets leave the stock without a shipment. */
export async function takeOutPallets(
  ctx: TenantFunctionContext,
  args: InBuilding & { readonly palletIds: PalletIds } & OutInput,
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const details = outDetails(args);
  if (isRefusal(details)) return details;
  const refusal = beingCounted(here) ?? underAnother(here);
  if (refusal) return refusal;
  const pallets = onlyPallets(here);
  await unbook(
    ctx,
    pallets.map(({ _id }) => _id),
    seats,
  );
  for (const pallet of pallets) {
    await seats.letGo(pallet);
    await retirePallet(
      ctx,
      pallet,
      retirementOf(details.reason),
      details.reason,
    );
  }
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: OUT_REASONS[details.reason],
      key: "pallets.takenOut",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        note: details.note,
      },
      reason: details.reason,
      ...(details.party ? { party: details.party } : {}),
    },
  };
}

/** The pallet is not in stock any more. Its place was let go before. */
export async function retirePallet(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  kind: Parameters<typeof palletRetirementPatch>[0],
  reason?: string,
) {
  const now = Date.now();
  await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
    placementId: undefined,
    ...palletStatusPatch(unplacedStatus(pallet), now, pallet),
    ...palletRetirementPatch(kind, now, reason),
    ...stamp(ctx),
  });
}

/** Pallets that stayed missing are given up. The count booked them already. */
export async function giveUpMissing(
  ctx: TenantFunctionContext,
  args: InWarehouse & {
    readonly palletIds: PalletIds;
    readonly reason: string;
  },
): Change {
  const pallets = await palletRows(ctx, args.warehouseId, args.palletIds);
  if (isRefusal(pallets)) return pallets;
  const other = pallets.find(
    ({ retiredAt, retirementKind }) =>
      retiredAt === undefined || retirementKind !== "MISSING",
  );
  if (other) return refused("NOT_MISSING", { pallet: other.code });
  const buildingId = pallets[0]!.waitingBuildingId;
  const elsewhere = pallets.find((p) => p.waitingBuildingId !== buildingId);
  if (!buildingId || elsewhere)
    return refused("PALLET_ELSEWHERE", {
      pallet: (elsewhere ?? pallets[0]!).code,
    });
  const reason = typed(args.reason);
  if (!reason) return refused("REASON_NEEDED", undefined, "reason");
  for (const pallet of pallets)
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      ...palletRetirementPatch("WRITTEN_OFF", pallet.retiredAt!, reason),
      ...stamp(ctx),
    });
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId,
      kind: "WRITTEN_OFF",
      key: "pallets.givenUp",
      values: await namesOf(pallets, productReader(ctx, args.warehouseId)),
      reason,
    },
  };
}

/** The number of pieces or the size was wrong in the system. */
export async function correctPallet(
  ctx: TenantFunctionContext,
  args: InWarehouse & {
    readonly buildingId?: Id<"storageBuildings"> | undefined;
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces?: number | undefined;
    readonly size?: LoadSize | undefined;
    readonly reason: string;
    readonly rev?: number | undefined;
  },
): Change {
  const { places } = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, [args.palletId], places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet, open } = item;
  const { code } = pallet;
  const buildingId = args.buildingId ?? buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: code });
  if (args.rev !== undefined && args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: code });
  const reason = typed(args.reason);
  if (!reason) return refused("REASON_NEEDED", undefined, "reason");
  const pieces = args.pieces ?? pallet.quantity;
  const product = await productReader(ctx, args.warehouseId)(pallet.productId);
  // What stands there already stays right, whatever its unit became.
  if (args.pieces !== undefined && !piecesOk(pieces, product?.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  if (args.size && !sizeOk(args.size))
    return refused("SIZE_INVALID", undefined, "size");
  const size = args.size && sizeFields(args.size);
  const sized =
    size !== undefined &&
    (size.widthMm !== pallet.widthMm ||
      size.lengthMm !== pallet.lengthMm ||
      size.heightMm !== pallet.heightMm);
  if (pieces === pallet.quantity && !sized) return refused("NOTHING_CHANGED");
  const goods =
    pieces === pallet.quantity
      ? pallet
      : await countedAgain(ctx, pallet, pieces);
  const refusal =
    beingCounted(here) ??
    (await bookedPieces(ctx, pallet, goods)) ??
    (sized && open
      ? tooBigFor(open, palletRowOf({ ...pallet, ...size }))
      : null);
  if (refusal) return refusal;
  const kept = pieces > pallet.quantity && (await keepBooked(ctx, pallet));
  if (kept) return kept;
  await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
    quantity: pieces,
    ...(goods.jobs ? { jobs: goods.jobs } : {}),
    ...(size
      ? {
          widthMm: size.widthMm,
          lengthMm: size.lengthMm,
          heightMm: size.heightMm,
        }
      : {}),
    ...(open
      ? {}
      : palletStatusPatch(
          unplacedStatus({ ...pallet, ...size }),
          Date.now(),
          pallet,
        )),
    ...stamp(ctx),
  });
  const measuresOf = (row: Pick<Pallet, "widthMm" | "lengthMm" | "heightMm">) =>
    sizeText([row.widthMm, row.lengthMm, row.heightMm]);
  const counted = pieces !== pallet.quantity;
  const shared = counted && isShared(pallet) ? goods.jobs : undefined;
  return {
    documentId: pallet._id,
    event: {
      buildingId,
      kind: "CORRECTED",
      key: shared
        ? "pallets.correctedShared"
        : `pallets.${counted ? "corrected" : "resized"}`,
      values: {
        pallet: code,
        ...(counted
          ? { from: pallet.quantity, to: pieces, unit: product?.unit ?? "" }
          : {}),
        ...(shared ? { jobs: await partsText(ctx, shared) } : {}),
        ...(sized && size
          ? { sizeFrom: measuresOf(pallet), sizeTo: measuresOf(size) }
          : {}),
      },
      reason,
    },
  };
}

/** A shipment waits for more pieces than would stay on the pallet. */
export async function bookedPieces(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  staying: Goods,
): Promise<StockRefusal | null> {
  if (!pallet.shipmentId || staying.quantity >= pallet.quantity) return null;
  const booking = await bookingOf(ctx, pallet._id);
  return booking?.pieces === undefined ||
    booking.pieces > mostFor(booking, staying)
    ? refused("PALLET_BOOKED", { pallet: pallet.code })
    : null;
}
