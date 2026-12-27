/** Pieces come off a pallet: onto a new one, onto another one, or out. */
import type { Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { OUT_REASONS } from "../model/stock/reasons";
import { lotKey } from "../model/stock/receiving";
import type { StockChange, StockEvent } from "./command";
import { refuseJobPallets } from "./followJobs";
import {
  beingCounted,
  buildingWith,
  heightOk,
  isRefusal,
  isStored,
  lessPieces,
  mayAlso,
  palletsHere,
  piecesOk,
  underAnother,
  type Pallet,
} from "./handlingPallets";
import {
  bookedPieces,
  outDetails,
  retirementOf,
  retirePallet,
  type OutInput,
} from "./handlingStock";
import { productReader } from "./rules";
import { seating } from "./seating";
import { nextPalletCodes, refused, type StockRefusal } from "./shared";
import { unbook } from "./shipmentsBooking";

export type PiecesTo =
  | { readonly kind: "NEW"; readonly heightMm?: number | undefined }
  | { readonly kind: "PALLET"; readonly palletId: Id<"finishedGoodsPallets"> }
  | ({ readonly kind: "OUT" } & OutInput);

type Checked =
  | { readonly kind: "NEW"; readonly heightMm?: number | undefined }
  | { readonly kind: "PALLET"; readonly pallet: Pallet }
  | {
      readonly kind: "OUT";
      readonly details: Exclude<ReturnType<typeof outDetails>, StockRefusal>;
    };

export async function takePiecesOff(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly buildingId?: Id<"storageBuildings"> | undefined;
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces: number;
    readonly to: PiecesTo;
    readonly rev?: number | undefined;
  },
): Promise<StockRefusal | StockChange> {
  const { pieces } = args;
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, [args.palletId], seats.places);
  if (isRefusal(here)) return here;
  const item = here[0]!;
  const { pallet } = item;
  const { code } = pallet;
  const buildingId = args.buildingId ?? buildingWith(item);
  if (!buildingId) return refused("PALLET_NOT_PLACED", { pallet: code });
  if (args.rev !== undefined && args.rev !== pallet.updatedAt)
    return refused("CHANGED_MEANWHILE", { pallet: code });
  const product = await productReader(ctx, args.warehouseId)(pallet.productId);
  if (!piecesOk(pieces, product?.unit))
    return refused("PIECES_INVALID", undefined, "pieces");
  const left = lessPieces(pallet.quantity, pieces);
  if (left < 0)
    return refused(
      "NOT_ENOUGH_PIECES",
      { pallet: code, pieces: pallet.quantity },
      "pieces",
    );
  const counted = beingCounted(here);
  if (counted) return counted;
  const to = await checkTarget(ctx, args, { pallet, buildingId, left });
  if (isRefusal(to)) return to;
  const refusal =
    (left ? null : underAnother(here)) ??
    // An empty pallet that leaves takes its booking along.
    (to.kind === "OUT" && !left ? null : await bookedPieces(ctx, pallet, left));
  if (refusal) return refusal;

  const event = await putPieces(ctx, { pallet, buildingId, pieces }, to);
  if (left)
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      quantity: left,
      ...stamp(ctx),
    });
  else {
    await unbook(ctx, [pallet._id], seats);
    await seats.letGo(pallet);
    await (to.kind === "OUT"
      ? retirePallet(
          ctx,
          pallet,
          retirementOf(to.details.reason),
          to.details.reason,
        )
      : retirePallet(ctx, pallet, "REPACKED"));
    await seats.settle();
  }
  return {
    documentId: pallet._id,
    event: {
      ...event,
      buildingId,
      values: {
        pallet: code,
        pieces,
        unit: product?.unit ?? "",
        product: product?.name ?? "",
        ...event.values,
      },
    },
  };
}

interface Source {
  readonly pallet: Pallet;
  readonly buildingId: Id<"storageBuildings">;
}

/** Where the pieces go, checked before anything is written. */
async function checkTarget(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Id<"warehouses">; readonly to: PiecesTo },
  { pallet, buildingId, left }: Source & { readonly left: number },
): Promise<Checked | StockRefusal> {
  const { to, warehouseId } = args;
  if (to.kind === "NEW") {
    if (!left)
      return refused(
        "NOTHING_TO_SPLIT",
        { pallet: pallet.code, pieces: pallet.quantity },
        "pieces",
      );
    if (to.heightMm !== undefined && !heightOk(to.heightMm))
      return refused("SIZE_INVALID", undefined, "heightMm");
    return (await refuseJobPallets(ctx, [pallet])) ?? to;
  }
  if (to.kind === "OUT") {
    if (!(await mayAlso(ctx, CODE.stock.approveStock)))
      return refused("NOT_ALLOWED");
    const details = outDetails(to);
    return isRefusal(details) ? details : { kind: "OUT", details };
  }
  const { places } = seating(ctx, warehouseId);
  const here = await palletsHere(
    ctx,
    { warehouseId, buildingId },
    [to.palletId],
    places,
  );
  if (isRefusal(here)) return here;
  const target = here[0]!;
  const other = target.pallet;
  const codes = { pallet: pallet.code, other: other.code };
  if (other._id === pallet._id) return refused("SAME_PALLET", codes);
  if (!isStored(target))
    return refused("PALLET_NOT_PLACED", { pallet: other.code });
  if (
    other.productId !== pallet.productId ||
    lotKey(other.lot ?? "") !== lotKey(pallet.lot ?? "")
  )
    return refused("OTHER_GOODS", codes);
  if (other.holdReason !== pallet.holdReason)
    return refused("OTHER_HOLD", codes);
  if (other.shipmentId) return refused("PALLET_BOOKED", { pallet: other.code });
  const moving = target.open?.seats.some(
    (seat) => seat.pallet.id === other._id && seat.move,
  );
  if (moving) return refused("PALLET_MOVING", { pallet: other.code });
  return (
    beingCounted(here) ??
    (await refuseJobPallets(ctx, [pallet, other])) ?? {
      kind: "PALLET",
      pallet: other,
    }
  );
}

/** Writes the pieces where they go, and says so for the book. */
async function putPieces(
  ctx: TenantFunctionContext,
  { pallet, buildingId, pieces }: Source & { readonly pieces: number },
  to: Checked,
): Promise<Omit<StockEvent, "buildingId">> {
  const db = ctx.tenantDb;
  switch (to.kind) {
    case "NEW": {
      const { warehouseId, productId, widthMm, lengthMm } = pallet;
      const [code] = await nextPalletCodes(ctx, warehouseId, 1);
      const { heightMm } = to;
      const measured =
        widthMm !== undefined &&
        lengthMm !== undefined &&
        heightMm !== undefined;
      await db.insert("finishedGoodsPallets", {
        warehouseId,
        productId,
        code: code!,
        quantity: pieces,
        storageFormat: pallet.storageFormat ?? "PALLET",
        ...(widthMm === undefined ? {} : { widthMm }),
        ...(lengthMm === undefined ? {} : { lengthMm }),
        ...(heightMm === undefined ? {} : { heightMm }),
        ...(pallet.lot === undefined ? {} : { lot: pallet.lot }),
        ...(pallet.lotId ? { lotId: pallet.lotId } : {}),
        ...(pallet.expiresOn === undefined
          ? {}
          : { expiresOn: pallet.expiresOn }),
        ...(pallet.holdReason === undefined
          ? {}
          : { holdReason: pallet.holdReason }),
        arrivedAt: pallet.arrivedAt ?? pallet.createdAt,
        waitingBuildingId: buildingId,
        ...palletStatusPatch(
          unplacedStatus(measured ? { widthMm, lengthMm, heightMm } : {}),
          Date.now(),
        ),
        ...created(ctx),
      });
      return { kind: "CORRECTED", key: "pallets.split", values: { to: code! } };
    }
    case "PALLET":
      await db.patch("finishedGoodsPallets", to.pallet._id, {
        quantity: lessPieces(to.pallet.quantity, -pieces),
        // The older goods decide when it leaves.
        arrivedAt: Math.min(
          pallet.arrivedAt ?? pallet.createdAt,
          to.pallet.arrivedAt ?? to.pallet.createdAt,
        ),
        ...stamp(ctx),
      });
      return {
        kind: "CORRECTED",
        key: "pallets.merged",
        values: { to: to.pallet.code },
      };
    case "OUT":
      return {
        kind: OUT_REASONS[to.details.reason],
        key: "pallets.piecesOut",
        values: { note: to.details.note },
        reason: to.details.reason,
        ...(to.details.party ? { party: to.details.party } : {}),
      };
  }
}
