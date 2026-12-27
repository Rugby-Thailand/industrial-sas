/**
 * Pallets booked for a planned shipment. A booked pallet carries its
 * shipment, so nobody else can ship it; `stockShipmentPallets` says how much
 * of it leaves and whether it was loaded.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isStaging } from "../model/stock/fit";
import { linesWithout, type BookedPallet } from "../model/stock/shipping";
import { activeMove } from "./places";
import { stockRules } from "./rules";
import { seating, type Seating } from "./seating";
import { MAX_PALLETS } from "./shared";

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
 * for pieces still gets what was booked; the rest of the pallet stays.
 */
export async function keepBooked(ctx: TenantFunctionContext, pallet: Pallet) {
  const row = await bookingOf(ctx, pallet._id);
  if (!row || row.byHand || row.pieces !== undefined) return;
  const { lines } = await ctx.tenantDb.getX<Shipment>(
    "stockShipments",
    row.shipmentId,
  );
  const line = lines.find(({ productId }) => productId === pallet.productId);
  if (line?.unit === "PIECES")
    await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
      pieces: pallet.quantity,
    });
}

/** More than a shipment may have: one that is too big must not stop a list. */
const MAX_READ = 2 * MAX_PALLETS;
export const activeBookings = (
  ctx: TenantFunctionContext,
  shipmentId: string,
): Promise<readonly Booking[]> =>
  ctx.tenantDb
    .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
      { field: "shipmentId", value: shipmentId },
      { field: "active", value: true },
    ])
    .all(MAX_READ);
export const bookedPallets = (
  ctx: TenantFunctionContext,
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
  ctx: TenantFunctionContext,
  shipmentId: string,
) => bookedPallets(ctx, await activeBookings(ctx, shipmentId));

/** Books pallets that are not booked yet. */
export async function book(
  ctx: TenantFunctionContext,
  shipment: Pick<Shipment, "_id" | "warehouseId" | "buildingId">,
  picks: readonly {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces?: number | undefined;
    readonly byHand: boolean;
    /** It is on the truck already. */
    readonly loaded?: Partial<Pick<Booking, "scannedAt">>;
  }[],
) {
  for (const { palletId, pieces, byHand, loaded } of picks) {
    await ctx.tenantDb.insert("stockShipmentPallets", {
      warehouseId: shipment.warehouseId,
      buildingId: shipment.buildingId,
      shipmentId: shipment._id,
      palletId,
      ...(pieces === undefined ? {} : { pieces }),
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
 * `held` it stays open even when it is empty then: somebody still has to take
 * these pallets off it.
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
    if (!row) {
      // Held on a truck before, and now it is gone from there as well.
      const was = held ? null : await heldOnTruck(ctx, palletId);
      if (was) await offForReal(ctx, was);
      continue;
    }
    const pallet = await db.getX<Pallet>("finishedGoodsPallets", palletId);
    const list = taken.get(row.shipmentId) ?? [];
    taken.set(row.shipmentId, [...list, bookedNow(row, pallet)]);
  }
  for (const [shipmentId, booked] of taken) {
    const shipment = await db.getX<Shipment>("stockShipments", shipmentId);
    const { shortShipments } = await stockRules(ctx, shipment.warehouseId);
    await freeBooked(ctx, booked, seats ?? seating(ctx, shipment.warehouseId));
    if (shipment.status === "LOADING") {
      if (!held) await endEmpty(ctx, shipmentId);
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

/** More were put on and taken off again than anybody does with one truck. */
const MAX_TAKEN_OFF = 500;

/** What was taken off a truck again. */
export const takenOff = async (
  ctx: TenantFunctionContext,
  load: Pick<Shipment, "_id">,
) =>
  (
    await ctx.tenantDb
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_shipmentId_active", [
        { field: "shipmentId", value: load._id },
        { field: "active", value: false },
      ])
      .upTo(MAX_TAKEN_OFF)
  ).rows;

/**
 * Pallets that were put on hold while they were on this truck. The hold took
 * their booking away, but somebody has to take them off for real: until then
 * the truck may not leave.
 */
export async function stoppedOn(
  ctx: TenantFunctionContext,
  load: Pick<Shipment, "_id">,
): Promise<Booked[]> {
  const stopped = new Map<string, Booked>();
  for (const row of await takenOff(ctx, load)) {
    if (row.loadedAt === undefined || stopped.has(row.palletId)) continue;
    const pallet = await ctx.tenantDb.getX<Pallet>(
      "finishedGoodsPallets",
      row.palletId,
    );
    if (
      pallet.holdReason !== undefined &&
      pallet.shipmentId === undefined &&
      pallet.retiredAt === undefined
    )
      stopped.set(row.palletId, bookedNow(row, pallet));
  }
  return [...stopped.values()];
}

/**
 * Where a pallet was loaded before a hold took its booking away. Null: it is
 * on no truck that is being filled, or somebody took it off for real.
 */
async function heldOnTruck(ctx: TenantFunctionContext, palletId: string) {
  const { rows } = await ctx.tenantDb
    .byIndex<Booking>("stockShipmentPallets", "by_orgId_palletId_active", [
      { field: "palletId", value: palletId },
      { field: "active", value: false },
    ])
    .upTo(MAX_TAKEN_OFF);
  for (const row of rows) {
    if (row.loadedAt === undefined) continue;
    const { status } = await ctx.tenantDb.getX<Shipment>(
      "stockShipments",
      row.shipmentId,
    );
    if (status === "LOADING") return row;
  }
  return null;
}

export const NOT_LOADED = {
  loadedAt: undefined,
  loadedByUserId: undefined,
} as const;

async function offForReal(ctx: TenantFunctionContext, row: Booking) {
  await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
    ...NOT_LOADED,
    scannedAt: undefined,
  });
  await endEmpty(ctx, row.shipmentId);
}

/** Where a pallet was put after it was loaded: then it is not on the truck. */
export async function putAwaySince(
  ctx: TenantFunctionContext,
  { row, pallet }: Pick<Booked, "row" | "pallet">,
) {
  if (!pallet.placementId) return false;
  const placement = await ctx.tenantDb.getX<Doc<"finishedGoodsPlacements">>(
    "finishedGoodsPlacements",
    pallet.placementId,
  );
  const seatedAt = "seatedAt" in placement ? placement.seatedAt : undefined;
  return (seatedAt ?? 0) > (row.loadedAt ?? 0);
}

/**
 * The hold of these pallets has ended. Those that nobody took off their truck
 * meanwhile are still on it, and leave with it.
 */
export async function backOnTruck(
  ctx: TenantFunctionContext,
  palletIds: readonly Id<"finishedGoodsPallets">[],
) {
  for (const palletId of palletIds) {
    const row = await heldOnTruck(ctx, palletId);
    if (!row) continue;
    const pallet = await ctx.tenantDb.getX<Pallet>(
      "finishedGoodsPallets",
      palletId,
    );
    if (await putAwaySince(ctx, { row, pallet })) {
      await offForReal(ctx, row);
      continue;
    }
    const { part, pieces } = bookedNow(row, pallet);
    await ctx.tenantDb.patch("stockShipmentPallets", row._id, {
      active: true,
      pieces: part ? pieces : undefined,
    });
    await ctx.tenantDb.patch("finishedGoodsPallets", palletId, {
      shipmentId: row.shipmentId,
      ...stamp(ctx),
    });
  }
}

/** A truck that is being filled is over once nothing is on it any more. */
export async function endEmpty(
  ctx: TenantFunctionContext,
  shipmentId: Id<"stockShipments">,
) {
  if ((await activeBookings(ctx, shipmentId)).length) return;
  // Somebody still has to take these off.
  if ((await stoppedOn(ctx, { _id: shipmentId })).length) return;
  await ctx.tenantDb.patch("stockShipments", shipmentId, {
    status: "CANCELLED",
    ...stamp(ctx),
  });
}
