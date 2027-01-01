/**
 * Pallets booked for a shipment. A booked pallet carries its shipment, so
 * nobody else can ship it; `stockShipmentPallets` says how much of it leaves
 * and whether it was loaded.
 *
 * On a truck that is filled on the loading page, with stops or without a plan,
 * the booking says that the pallet is on it, and only that: a pallet is on the
 * truck exactly as long as its booking is active. Three things end it: somebody takes the pallet off, the
 * truck leaves, or the pallet leaves the stock. A hold does not. It only stops
 * the truck until the hold ends or somebody takes the pallet off. A count does
 * not either: the pallet is not on its spot, so the truck may leave while that
 * spot has to stay as it is.
 */
import { nextSignOf, type NextSign } from "../model/stock/nextSigns";
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { sha256Hex } from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isStaging } from "../model/stock/fit";
import { isShared, piecesOf, type Goods } from "../model/stock/palletParts";
import { linesWithout, type BookedPallet } from "../model/stock/shipping";
import { isTruck } from "../model/stock/truckPlan";
import { activeMove } from "./places";
import { changesOf, type RecordedChange } from "./recorder";
import { stockRules } from "./rules";
import { seating, type Seating } from "./seating";
import { MAX_PALLETS, refused, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Shipment = Doc<"stockShipments">;
export type Booking = Doc<"stockShipmentPallets">;
export type ShipmentLine = Shipment["lines"][number];

export interface Booked {
  readonly row: Booking;
  readonly pallet: Pallet;
  /** What leaves. */
  readonly pieces: number;
  /** The rest of the pallet stays. */
  readonly part: boolean;
}

/** The pallet may have fewer pieces by now than when it was booked. */
export const bookedNow = (row: Booking, pallet: Pallet): Booked => {
  const part = row.pieces !== undefined && row.pieces < pallet.quantity;
  return { row, pallet, part, pieces: part ? row.pieces! : pallet.quantity };
};

/** So many pieces of the pallet can leave with this booking at most. */
export const mostFor = (
  { jobId }: Pick<Booking, "jobId">,
  { quantity, jobs }: Goods,
) => (jobId && jobs ? piecesOf(jobs, jobId) : quantity);

export const countsAs = ({ row, pallet, pieces }: Booked) => ({
  productId: pallet.productId,
  pieces,
  byHand: row.byHand,
});

/** What books this pallet now, if anything. */
export const bookingOf = (ctx: TenantFunctionContext, palletId: string) =>
  ctx.tenantDb
    .byIndex<Booking>("stockShipmentPallets", "by_orgId_palletId_active", [
      { field: "palletId", value: palletId },
      { field: "active", value: true },
    ])
    .first();

/**
 * More turns out to be on a pallet that leaves whole. A shipment that asks
 * for pieces still gets what was booked; the rest of the pallet stays. One
 * that jobs share only goes whole on a plan, so it has to come off first.
 */
export async function keepBooked(
  ctx: TenantFunctionContext,
  pallet: Pallet,
): Promise<StockRefusal | null> {
  const row = await bookingOf(ctx, pallet._id);
  if (!row || row.byHand || row.pieces !== undefined) return null;
  const { lines } = await ctx.tenantDb.getX<Shipment>(
    "stockShipments",
    row.shipmentId,
  );
  const line = lines.find(({ productId }) => productId === pallet.productId);
  if (line?.unit !== "PIECES") return null;
  if (isShared(pallet))
    return refused("PALLET_BOOKED", { pallet: pallet.code });
  await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
    pieces: pallet.quantity,
  });
  return null;
}

/**
 * Pallets that a change sent away with a truck of the loading page, or brought
 * back onto one. Whoever counts their spots does not see them there, before or
 * after it, so for a count nothing moved.
 */
export async function goneByTruck(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
): Promise<ReadonlySet<string>> {
  const gone = new Set<string>();
  for (const { before, after } of changesOf<Booking>(
    changes,
    "stockShipmentPallets",
  )) {
    if (!before || before.active === after.active) continue;
    const shipment = await ctx.tenantDb.getX<Shipment>(
      "stockShipments",
      after.shipmentId,
    );
    if (isTruck(shipment)) gone.add(after.palletId);
  }
  return gone;
}

/** More than a shipment may have: one that is too big must not stop a list. */
const MAX_READ = 2 * MAX_PALLETS;
export const activeBookings = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  shipmentId: string,
): Promise<readonly Booking[]> =>
  ctx.tenantDb
    .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
      { field: "shipmentId", value: shipmentId },
      { field: "active", value: true },
    ])
    .all(MAX_READ);
/**
 * What is on a truck, in a few letters: another pallet, one less, or a part
 * instead of all of it gives others. Whoever says that a truck leaves says it
 * of the truck they saw.
 */
export const truckKey = (rows: readonly Booking[]) =>
  sha256Hex(
    rows
      .map(({ palletId, pieces, jobId }) => [palletId, pieces, jobId].join())
      .sort()
      .join(" "),
  );
export const bookedPallets = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  rows: readonly Booking[],
): Promise<Booked[]> =>
  Promise.all(
    rows.map(async (row) =>
      bookedNow(
        row,
        await ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", row.palletId),
      ),
    ),
  );
/** The pallets a shipment has booked now. */
export const bookingsOf = async (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  shipmentId: string,
) => bookedPallets(ctx, await activeBookings(ctx, shipmentId));

/** Books pallets that are not booked yet. */
export async function book(
  ctx: TenantFunctionContext,
  shipment: Pick<Shipment, "_id" | "warehouseId" | "buildingId">,
  picks: readonly {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces?: number | undefined;
    /** Of this job, when several share the pallet. */
    readonly jobId?: Booking["jobId"];
    readonly byHand: boolean;
    /** It is on the truck already. */
    readonly loaded?: Partial<Pick<Booking, "scannedAt">>;
  }[],
) {
  for (const { palletId, pieces, jobId, byHand, loaded } of picks) {
    await ctx.tenantDb.insert("stockShipmentPallets", {
      warehouseId: shipment.warehouseId,
      buildingId: shipment.buildingId,
      shipmentId: shipment._id,
      palletId,
      ...(pieces === undefined ? {} : { pieces }),
      ...(jobId ? { jobId } : {}),
      byHand,
      active: true,
      ...(loaded
        ? {
            loadedAt: Date.now(),
            loadedByUserId: ctx.tenant.actor._id,
            ...loaded,
          }
        : {}),
      createdAt: Date.now(),
      createdByUserId: ctx.tenant.actor._id,
    });
    await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
      shipmentId: shipment._id,
      ...stamp(ctx),
    });
  }
}

/**
 * Pallets go back to free stock. A move to the waiting area that nobody
 * started is dropped: only goods that leave may stand there.
 */
export async function freeBooked(
  ctx: TenantFunctionContext,
  booked: readonly Booked[],
  seats: Seating,
) {
  const db = ctx.tenantDb;
  for (const { row, pallet } of booked) {
    await db.patch("stockShipmentPallets", row._id, { active: false });
    await db.patch("finishedGoodsPallets", pallet._id, {
      shipmentId: undefined,
      ...stamp(ctx),
    });
    const move = await activeMove(ctx, pallet._id);
    if (move?.status !== "RESERVED") continue;
    const target = await seats.places.openFor(
      await db.getX<Doc<"finishedGoodsPlacements">>(
        "finishedGoodsPlacements",
        move.targetPlacementId,
      ),
    );
    if (target && isStaging(target.place)) await seats.cancel([move]);
  }
}

/**
 * Takes pallets off their shipments, inside another change: a hold, a loss or
 * a count. The shipment is then short by them, or asks for less when the
 * warehouse does not keep short shipments; one without anything left ends.
 * Pallets that are not booked are skipped.
 *
 * A truck that is being filled asks for nothing, so it only loses them. With
 * `held` it keeps them: they are still on it.
 *
 * Call it before the change writes the pallets, and pass the change's own
 * `seats` when it has any, so both see the same places.
 */
export async function unbook(
  ctx: TenantFunctionContext,
  palletIds: readonly Id<"finishedGoodsPallets">[],
  seats?: Seating,
  { held = false }: { readonly held?: boolean } = {},
) {
  const db = ctx.tenantDb;
  const taken = new Map<Id<"stockShipments">, Booked[]>();
  for (const palletId of palletIds) {
    const row = await bookingOf(ctx, palletId);
    if (!row) continue;
    const pallet = await db.getX<Pallet>("finishedGoodsPallets", palletId);
    const list = taken.get(row.shipmentId) ?? [];
    taken.set(row.shipmentId, [...list, bookedNow(row, pallet)]);
  }
  for (const [shipmentId, booked] of taken) {
    const shipment = await db.getX<Shipment>("stockShipments", shipmentId);
    if (held && isTruck(shipment)) continue;
    const { shortShipments } = await stockRules(ctx, shipment.warehouseId);
    await freeBooked(ctx, booked, seats ?? seating(ctx, shipment.warehouseId));
    if (isTruck(shipment)) {
      await openWhileFilled(ctx, shipmentId);
      continue;
    }
    const lines = booked.reduce<ShipmentLine[]>(
      (left, item) =>
        linesWithout(
          left,
          countsAs(item) satisfies BookedPallet,
          shortShipments,
        ),
      shipment.lines,
    );
    const empty = !lines.length && !(await bookingsOf(ctx, shipmentId)).length;
    await db.patch("stockShipments", shipmentId, {
      lines,
      ...(empty ? { status: "CANCELLED" as const } : {}),
      ...stamp(ctx),
    });
  }
}

/** Pallets on hold that somebody still has to take off this truck. */
export const stoppedOn = (booked: readonly Booked[]) =>
  booked.filter(({ pallet }) => pallet.holdReason !== undefined);

/**
 * All that has to come off again: on hold, or with a machine sign that came
 * back, or counts again, while it was on the truck.
 */
export const mustComeOff = (
  booked: readonly Booked[],
  nextSigns: readonly NextSign[],
) => {
  const held = stoppedOn(booked);
  return booked.filter(
    (item) => held.includes(item) || nextSignOf(nextSigns, item.pallet),
  );
};

/**
 * The machine it still has to go to before a customer gets it, as a refusal.
 * To one of our own buildings it may go: the machine can stand there.
 */
export async function notFinished(
  ctx: TenantFunctionContext,
  { _id, code, next, warehouseId }: Pallet,
) {
  // Most pallets are ready, and that costs no read.
  if (next === undefined) return null;
  const { nextSigns } = await stockRules(ctx, warehouseId);
  return nextSignOf(nextSigns, { next })
    ? refused("PALLET_NOT_FINISHED", { pallet: code, next, palletId: _id })
    : null;
}

export const NOT_LOADED = {
  loadedAt: undefined,
  loadedByUserId: undefined,
} as const;

/**
 * Where a whole pallet was put after it was loaded: then it is not on the
 * truck. Of a part that goes, only the rest was put away.
 */
export async function putAwaySince(
  ctx: TenantFunctionContext,
  { row, pallet, part }: Booked,
) {
  if (part || !pallet.placementId) return false;
  const placement = await ctx.tenantDb.getX<Doc<"finishedGoodsPlacements">>(
    "finishedGoodsPlacements",
    pallet.placementId,
  );
  const seatedAt = "seatedAt" in placement ? placement.seatedAt : undefined;
  return (seatedAt ?? 0) > (row.loadedAt ?? 0);
}

/**
 * A truck is `LOADING` while something is on it. While nothing is, one with
 * stops is `PLANNED` and one without a plan is `CANCELLED`. Call it after
 * pallets went on or came off. As it follows from the bookings, undoing never
 * writes it back by itself.
 */
export async function openWhileFilled(
  ctx: TenantFunctionContext,
  shipmentId: Id<"stockShipments">,
) {
  const load = await ctx.tenantDb.getX<Shipment>("stockShipments", shipmentId);
  if (!isTruck(load) || load.status === "SENT") return;
  const status = (await activeBookings(ctx, shipmentId)).length
    ? "LOADING"
    : load.stops && load.status !== "CANCELLED"
      ? "PLANNED"
      : "CANCELLED";
  if (status !== load.status)
    await ctx.tenantDb.patch("stockShipments", shipmentId, {
      status,
      ...stamp(ctx),
    });
}
