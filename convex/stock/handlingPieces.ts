/** Pieces come off a pallet: onto a new one, onto another one, or out. */
import { nextSignOf } from "../model/stock/nextSigns";
import type { Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import {
  goodsOf,
  holding,
  MAX_JOBS,
  partsWith,
  partsWithout,
} from "../model/stock/palletParts";
import { OUT_REASONS } from "../model/stock/reasons";
import { lotKey } from "../model/stock/receiving";
import type { StockChange, StockEvent } from "./command";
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
import { packedAtOf, timesTogether } from "./jobTimes";
import {
  jobLinesOf,
  jobTaken,
  MOST_LINES,
  numberOnJob,
  partsOf,
  strangerAmong,
  type JobId,
  type Part,
} from "./palletJobs";
import { productReader, stockRules } from "./rules";
import { seating } from "./seating";
import { nextPalletCodes, refused, type StockRefusal } from "./shared";
import { unbook } from "./shipmentsBooking";

export type PiecesTo =
  | { readonly kind: "NEW"; readonly heightMm?: number | undefined }
  | { readonly kind: "PALLET"; readonly palletId: Id<"finishedGoodsPallets"> }
  | ({ readonly kind: "OUT" } & OutInput);

type Checked =
  | { readonly kind: "NEW"; readonly heightMm?: number | undefined }
  | {
      readonly kind: "PALLET";
      readonly pallet: Pallet;
      /** What is of which job on it afterwards. Empty: it has no job. */
      readonly parts: readonly Part[];
      /** Its sign once the goods are on it. */
      readonly next: Pallet["next"];
    }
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
    /** Of which job, when several have pieces on it and not all of it goes. */
    readonly jobId?: JobId | undefined;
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
  const ofJob = await jobTaken(ctx, pallet, pieces, args.jobId);
  if (ofJob && typeof ofJob !== "string") return ofJob;
  // Without a job in particular, these are all pieces of all its jobs.
  const parts = await partsOf(ctx, pallet);
  const moving = ofJob ? [{ jobId: ofJob, pieces }] : holding(parts);
  const { jobs } = goodsOf(partsWithout(parts, moving));
  const staying = { quantity: left, jobs };
  const to = await checkTarget(ctx, args, { pallet, buildingId, left, moving });
  if (isRefusal(to)) return to;
  const refusal =
    (left ? null : underAnother(here)) ??
    // An empty pallet that leaves takes its booking along.
    (to.kind === "OUT" && !left
      ? null
      : await bookedPieces(ctx, pallet, staying));
  if (refusal) return refusal;

  const event = await putPieces(
    ctx,
    { pallet, buildingId, pieces, moving },
    to,
  );
  if (left)
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      quantity: left,
      jobs,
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
  /** What comes off it, job by job. Empty: it has no job. */
  readonly moving: readonly Part[];
}

/** Where the pieces go, checked before anything is written. */
async function checkTarget(
  ctx: TenantFunctionContext,
  args: { readonly warehouseId: Id<"warehouses">; readonly to: PiecesTo },
  { pallet, buildingId, left, moving }: Source & { readonly left: number },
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
    return to;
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
  const onItsWay = target.open?.seats.some(
    (seat) => seat.pallet.id === other._id && seat.move,
  );
  if (onItsWay) return refused("PALLET_MOVING", { pallet: other.code });
  const counted = beingCounted(here);
  if (counted) return counted;
  // One number has one sign, so two that differ stay two pallets.
  let next = other.next;
  if (pallet.next !== undefined || other.next !== undefined) {
    const { nextSigns } = await stockRules(ctx, pallet.warehouseId);
    const sign = nextSignOf(nextSigns, other);
    if (nextSignOf(nextSigns, pallet) !== sign)
      return refused("OTHER_NEXT", codes);
    // A switched-off one does not come back later with these goods.
    next = sign ?? undefined;
  }
  const parts = await partsTogether(ctx, codes, moving, other);
  return isRefusal(parts)
    ? parts
    : { kind: "PALLET", pallet: other, parts, next };
}

/**
 * What is of which job on `other` once these pieces are on it. Pieces of a job
 * only go onto a pallet for the same customer. With one that has no job they
 * are not put together: nobody could tell any more which of them are ordered.
 */
async function partsTogether(
  ctx: TenantFunctionContext,
  codes: { readonly pallet: string; readonly other: string },
  moving: readonly Part[],
  other: Pallet,
): Promise<readonly Part[] | StockRefusal> {
  const there = await partsOf(ctx, other);
  if (!moving.length && !there.length) return [];
  if (!moving.length || !there.length)
    return refused("ONLY_ONE_HAS_A_JOB", codes);
  const together = partsWith(there, moving);
  if (holding(together).length > MAX_JOBS || together.length > MOST_LINES)
    return refused("TOO_MANY_JOBS", { most: MAX_JOBS });
  const differ = await strangerAmong(ctx, together);
  return differ ? refused("JOBS_DO_NOT_MATCH", differ) : together;
}

/** Writes the pieces where they go, and says so for the book. */
async function putPieces(
  ctx: TenantFunctionContext,
  { pallet, buildingId, pieces, moving }: Source & { readonly pieces: number },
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
      const palletId = (await db.insert("finishedGoodsPallets", {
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
        ...(moving.length
          ? {
              ofJob: true as const,
              jobsPackedAt: moving.map(({ jobId }) => ({
                jobId,
                at: packedAtOf(pallet, jobId),
              })),
            }
          : {}),
        // What still has to happen to the goods happens to these too.
        ...(pallet.next === undefined ? {} : { next: pallet.next }),
        waitingBuildingId: buildingId,
        ...palletStatusPatch(
          unplacedStatus(measured ? { widthMm, lengthMm, heightMm } : {}),
          Date.now(),
        ),
        ...created(ctx),
      })) as Id<"finishedGoodsPallets">;
      // It is a pallet of the job like any other, with the next number.
      for (const { jobId } of moving)
        await numberOnJob(ctx, { _id: palletId, warehouseId }, jobId);
      return { kind: "CORRECTED", key: "pallets.split", values: { to: code! } };
    }
    case "PALLET": {
      const known = await jobLinesOf(ctx, to.pallet._id);
      for (const { jobId } of moving)
        if (!known.some((line) => line.jobId === jobId))
          await numberOnJob(ctx, to.pallet, jobId);
      await db.patch("finishedGoodsPallets", to.pallet._id, {
        quantity: lessPieces(to.pallet.quantity, -pieces),
        jobs: goodsOf(to.parts).jobs,
        next: to.next,
        jobsPackedAt: timesTogether(
          to.pallet,
          known,
          pallet,
          moving.map(({ jobId }) => jobId),
        ),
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
    }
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
