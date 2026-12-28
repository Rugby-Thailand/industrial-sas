/**
 * Puts pallets on places, moves them and takes them off again. Every write to
 * a placement or a move of the storage map is here, so stacks, reservations
 * and moves stay in step with each other.
 *
 * It does not ask whether a pallet may go somewhere: commands check with
 * `roomIn` first, before any write.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import type { BoardPallet, Seat } from "../model/stock/board";
import {
  fitOf,
  freeSeats,
  hasBoards,
  isStaging,
  levelHeight,
  reseated,
  seatOrigin,
} from "../model/stock/fit";
import { placeOfRows } from "../model/storageMap/rows";
import {
  activeMove,
  isTooBig,
  openPlaces,
  palletRowOf,
  type OpenPlace,
  type Places,
} from "./places";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Move = Doc<"finishedGoodsMoves">;

export interface StoreOptions {
  /** How the place was confirmed, when somebody scanned or typed it. */
  readonly verified?: "SCAN" | "MANUAL" | undefined;
}

/** The box a pallet fills on one position of a place, for older readers. */
function boxAt(
  {
    place,
    settings,
    zone,
    seats,
  }: Pick<OpenPlace, "place" | "settings" | "zone" | "seats">,
  { w: wide, d: deep, h: high }: Pick<BoardPallet, "w" | "d" | "h">,
  seat: Seat,
) {
  const fit = fitOf(place, settings);
  const w = wide ?? fit.pw;
  const d = deep ?? fit.pd;
  const across = w <= d === fit.pw <= fit.pd;
  const size = across ? { w, d } : { w: d, d: w };
  const at = seatOrigin(place, fit, seat.c, size);
  const under = seats.filter((s) => s.c === seat.c && s.l < seat.l);
  const below = hasBoards(place)
    ? seat.l * levelHeight(place, fit)
    : under.reduce((sum, s) => sum + (s.pallet.h ?? 0), 0);
  const on = hasBoards(place)
    ? undefined
    : under.find((s) => s.l === seat.l - 1);
  return {
    xMm: at.x + place.x - zone.xMm,
    yMm: at.y + place.y - zone.yMm,
    zMm: Math.round(place.z + below),
    widthMm: size.w,
    depthMm: size.d,
    heightMm: high ?? Math.round(levelHeight(place, fit)),
    rotation: across ? (0 as const) : (90 as const),
    supportPalletId: on?.pallet.id as Id<"finishedGoodsPallets"> | undefined,
  };
}

/** The older pages know an area's default position as the area itself. */
const onExact = ({ position }: Pick<OpenPlace, "position">) =>
  position && !position.isDefault ? { supportPositionId: position._id } : {};

export function seating(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  places: Places = openPlaces(ctx, warehouseId),
) {
  const db = ctx.tenantDb;
  /** Places whose stacks may have a gap. */
  const left = new Set<OpenPlace>();

  const heldPlacements = async (palletId: string) =>
    (
      await Promise.all(
        (["RESERVED", "STORED"] as const).map((status) =>
          db
            .byIndex<Placement>(
              "finishedGoodsPlacements",
              "by_orgId_palletId_status",
              [
                { field: "palletId", value: palletId },
                { field: "status", value: status },
              ],
            )
            .all(10),
        ),
      )
    ).flat();

  const hold = async (
    open: OpenPlace,
    pallet: Pallet,
    seat: Seat,
    status: "RESERVED" | "STORED",
    options: StoreOptions = {},
    target = false,
  ) => {
    const { place, zone } = open;
    const { supportPalletId, ...box } = boxAt(open, palletRowOf(pallet), seat);
    const positionCode = `${place.code}-${seat.c + 1}-${seat.l + 1}`;
    const id = await db.insert("finishedGoodsPlacements", {
      warehouseId,
      palletId: pallet._id,
      buildingId: zone.buildingId,
      floorId: zone.floorId,
      zoneId: zone._id,
      locationId: zone.locationId,
      ...onExact(open),
      ...(supportPalletId ? { supportPalletId } : {}),
      positionCode,
      qrValue: `ISAS:FG-POSITION:1:${warehouseId}:${positionCode}`,
      mode: "GEOMETRIC",
      slot: { c: seat.c, l: seat.l },
      ...box,
      status,
      ...(status === "STORED" ? { seatedAt: Date.now() } : {}),
      ...(options.verified
        ? {
            verifiedAt: Date.now(),
            verifiedByUserId: ctx.tenant.actor._id,
            verificationMethod: options.verified,
          }
        : {}),
      ...created(ctx),
    });
    open.seats.push({
      c: seat.c,
      l: seat.l,
      holdId: id,
      boxed: true,
      rests: { on: supportPalletId ?? null, zMm: box.zMm },
      pallet: palletRowOf(pallet),
      state: status === "STORED" ? "stored" : target ? "target" : "reserved",
    });
    return id as Id<"finishedGoodsPlacements">;
  };

  const release = async (placement: Placement) => {
    const open = await places.openFor(placement);
    const seat = open?.seats.find(({ holdId }) => holdId === placement._id);
    await db.patch("finishedGoodsPlacements", placement._id, {
      status: "RELEASED",
      ...(open && seat && isTooBig(open, seat.pallet) ? { tooBig: true } : {}),
      ...stamp(ctx),
    });
    if (!open) return;
    open.seats = open.seats.filter((seat) => seat.holdId !== placement._id);
    left.add(open);
  };

  const target = async (move: Move) =>
    db.getX<Placement>("finishedGoodsPlacements", move.targetPlacementId);

  /** The pallet's active move is over; its new place is free again. */
  const endMove = async (move: Move, status: "CANCELLED" | "RETURNED") => {
    const placement = await target(move);
    if (placement.status === "RESERVED") await release(placement);
    await db.patch("finishedGoodsMoves", move._id, {
      status,
      ...stamp(ctx),
    });
  };

  /** The older pages compare it, to notice that the new place changed. */
  const writtenAt = async (id: Id<"finishedGoodsPlacements">) =>
    (await db.getX<Placement>("finishedGoodsPlacements", id)).updatedAt;

  const insertMove = async (
    pallet: Pallet,
    source: Placement,
    targetId: Id<"finishedGoodsPlacements">,
    targetBuildingId: Id<"storageBuildings">,
    status: "RESERVED" | "COMPLETED",
    reason?: string,
  ) => {
    const made = created(ctx);
    return db.insert("finishedGoodsMoves", {
      warehouseId,
      palletId: pallet._id,
      sourcePlacementId: source._id,
      targetPlacementId: targetId,
      sourceBuildingId: source.buildingId,
      targetBuildingId,
      buildingIndexVersion: 1,
      sourceUpdatedAt: source.updatedAt,
      palletUpdatedAt: pallet.updatedAt,
      targetUpdatedAt: await writtenAt(targetId),
      ownerUserId: ctx.tenant.actor._id,
      status,
      ...(status === "COMPLETED" ? { completedAt: made.createdAt } : {}),
      ...(reason ? { reason } : {}),
      ...made,
    });
  };

  /** Everything a pallet holds is let go, with its move. */
  const letGo = async (pallet: Pallet) => {
    const move = await activeMove(ctx, pallet._id);
    if (move)
      await endMove(
        move,
        move.status === "IN_TRANSIT" ? "RETURNED" : "CANCELLED",
      );
    for (const placement of await heldPlacements(pallet._id))
      await release(placement);
  };

  return {
    places,

    /**
     * Pallets stand here from now on, wherever they were. They take the free
     * positions in order, so pass the pallet that goes in first, first.
     */
    async store(
      pallets: readonly Pallet[],
      open: OpenPlace,
      options: StoreOptions = {},
    ) {
      const seats = freeSeats(open);
      for (const [i, pallet] of pallets.entries()) {
        const before = (await heldPlacements(pallet._id)).find(
          (placement) => placement.status === "STORED",
        );
        await letGo(pallet);
        const id = await hold(open, pallet, seats[i]!, "STORED", options);
        if (before)
          await insertMove(
            pallet,
            before,
            id,
            open.zone.buildingId,
            "COMPLETED",
          );
        await db.patch("finishedGoodsPallets", pallet._id, {
          placementId: id,
          waitingBuildingId: undefined,
          // Out of the waiting area it waits for no truck any more.
          fetched: isStaging(open.place) ? pallet.fetched : undefined,
          ...palletStatusPatch("STORED", Date.now(), pallet),
          ...stamp(ctx),
        });
      }
    },

    /** Places are kept for pallets that wait. */
    async reserve(pallets: readonly Pallet[], open: OpenPlace) {
      const seats = freeSeats(open);
      for (const [i, pallet] of pallets.entries()) {
        await letGo(pallet);
        const id = await hold(open, pallet, seats[i]!, "RESERVED");
        await db.patch("finishedGoodsPallets", pallet._id, {
          placementId: id,
          ...palletStatusPatch("RESERVED", Date.now(), pallet),
          ...stamp(ctx),
        });
      }
    },

    /** Reserved pallets were put where they should go. */
    async confirm(pallets: readonly Pallet[], options: StoreOptions = {}) {
      for (const pallet of pallets) {
        const placement = await db.getX<Placement>(
          "finishedGoodsPlacements",
          pallet.placementId!,
        );
        await db.patch("finishedGoodsPlacements", placement._id, {
          status: "STORED",
          seatedAt: Date.now(),
          ...(options.verified
            ? {
                verifiedAt: Date.now(),
                verifiedByUserId: ctx.tenant.actor._id,
                verificationMethod: options.verified,
              }
            : {}),
          ...stamp(ctx),
        });
        await db.patch("finishedGoodsPallets", pallet._id, {
          waitingBuildingId: undefined,
          ...palletStatusPatch("STORED", Date.now(), pallet),
          ...stamp(ctx),
        });
      }
    },

    /** Reserved or stored pallets wait again, in this building. */
    async unplace(
      pallets: readonly Pallet[],
      waitingBuildingId: Id<"storageBuildings">,
    ) {
      for (const pallet of pallets) {
        await letGo(pallet);
        await db.patch("finishedGoodsPallets", pallet._id, {
          placementId: undefined,
          waitingBuildingId,
          fetched: undefined,
          ...palletStatusPatch(unplacedStatus(pallet), Date.now(), pallet),
          ...stamp(ctx),
        });
      }
    },

    /** Stored pallets get a new place; they stay where they are for now. */
    async plan(pallets: readonly Pallet[], open: OpenPlace, reason?: string) {
      const seats = freeSeats(open);
      for (const [i, pallet] of pallets.entries()) {
        const move = await activeMove(ctx, pallet._id);
        const id = await hold(open, pallet, seats[i]!, "RESERVED", {}, true);
        if (move) {
          await release(await target(move));
          await db.patch("finishedGoodsMoves", move._id, {
            targetPlacementId: id,
            targetBuildingId: open.zone.buildingId,
            targetUpdatedAt: await writtenAt(id),
            issue: undefined,
            ...stamp(ctx),
          });
          continue;
        }
        const source = await db.getX<Placement>(
          "finishedGoodsPlacements",
          pallet.placementId!,
        );
        await insertMove(
          pallet,
          source,
          id,
          open.zone.buildingId,
          "RESERVED",
          reason,
        );
      }
    },

    async pickUp(moves: readonly Move[]) {
      for (const move of moves)
        await db.patch("finishedGoodsMoves", move._id, {
          status: "IN_TRANSIT",
          pickedUpAt: Date.now(),
          pickupConfirmationMethod: "ACKNOWLEDGEMENT",
          ...stamp(ctx),
        });
    },

    /** Pallets arrived at the place their move goes to. */
    async arrive(moves: readonly Move[], options: StoreOptions = {}) {
      for (const move of moves) {
        const pallet = await db.getX<Pallet>(
          "finishedGoodsPallets",
          move.palletId,
        );
        // Whatever else it still holds, it stands in one place only.
        for (const placement of await heldPlacements(pallet._id))
          if (placement._id !== move.targetPlacementId)
            await release(placement);
        const arrived = await places.openFor(await target(move));
        if (arrived) {
          arrived.seats = arrived.seats.map((seat) =>
            seat.holdId === move.targetPlacementId
              ? { ...seat, state: "stored" }
              : seat,
          );
          // What stood below may have left since the move was planned.
          left.add(arrived);
        }
        await db.patch("finishedGoodsPlacements", move.targetPlacementId, {
          status: "STORED",
          seatedAt: Date.now(),
          ...(options.verified
            ? {
                verifiedAt: Date.now(),
                verifiedByUserId: ctx.tenant.actor._id,
                verificationMethod: options.verified,
              }
            : {}),
          ...stamp(ctx),
        });
        await db.patch("finishedGoodsPallets", pallet._id, {
          placementId: move.targetPlacementId,
          waitingBuildingId: undefined,
          fetched:
            arrived && isStaging(arrived.place) ? pallet.fetched : undefined,
          ...palletStatusPatch("STORED", Date.now(), pallet),
          ...stamp(ctx),
        });
        await db.patch("finishedGoodsMoves", move._id, {
          status: "COMPLETED",
          completedAt: Date.now(),
          completionConfirmationMethod: options.verified ?? "ACKNOWLEDGEMENT",
          ...stamp(ctx),
        });
      }
    },

    /** Planned moves are dropped; pallets that were picked up go back. */
    async cancel(moves: readonly Move[]) {
      for (const move of moves)
        await endMove(
          move,
          move.status === "IN_TRANSIT" ? "RETURNED" : "CANCELLED",
        );
    },

    /**
     * The pallet's place and move are free again. The caller writes the
     * pallet: it retires it, or sends it to another building.
     */
    letGo,

    /**
     * Last step of a command that took something away: pallets above a gap
     * come down, unless the gap is on a shelf. One that is still to come goes
     * on top of whatever got there before it. `changed` is a place that may
     * have gaps for another reason.
     */
    async settle(changed?: OpenPlace) {
      if (changed) left.add(changed);
      for (const open of left) {
        if (hasBoards(open.place)) continue;
        const levels = new Map<string, number>();
        const next = new Map<number, number>();
        const upwards = [...open.seats].sort((a, b) => a.l - b.l);
        for (const coming of [false, true])
          for (const { c, l, holdId, state } of upwards)
            if ((state === "target") === coming) {
              const free = next.get(c) ?? 0;
              const level = coming ? Math.max(l, free) : free;
              levels.set(holdId, level);
              next.set(c, level + 1);
            }
        const before = new Map(open.seats.map((seat) => [seat.holdId, seat.l]));
        open.seats = open.seats.map((seat) => ({
          ...seat,
          l: levels.get(seat.holdId)!,
        }));
        /** Columns in which a lower pallet changed. */
        const restacked = new Set<number>();
        for (const seat of [...open.seats].sort((a, b) => a.l - b.l)) {
          const { c, l, holdId, boxed, pallet, rests } = seat;
          if (!boxed) continue;
          const { zMm, supportPalletId } = boxAt(open, pallet, { c, l });
          const on = supportPalletId ?? null;
          // The older pages go by the pallet below, not by the level.
          const other =
            rests !== undefined &&
            (rests.on !== on || (restacked.has(c) && rests.zMm !== zMm));
          if (before.get(holdId) === l && !other) continue;
          restacked.add(c);
          await db.patch("finishedGoodsPlacements", holdId, {
            slot: { c, l },
            zMm,
            supportPalletId,
            // Older pallets left it to the lowest one of their stack.
            ...onExact(open),
            ...stamp(ctx),
          });
          open.seats = open.seats.map((one) =>
            one.holdId === holdId ? { ...one, rests: { on, zMm } } : one,
          );
        }
      }
      left.clear();
    },
  };
}
export type Seating = ReturnType<typeof seating>;

/**
 * Pallets that one change may put on other positions. Each takes about twenty
 * reads with the rows derived from it, of the 4,096 a change may do.
 */
export const MAX_RESEATED = 120;

/** Do pallets have to be written again when a place changes like this? */
const sameGrid = (a: OpenPlace, b: Pick<OpenPlace, "place" | "settings">) => {
  const [before, after] = [
    fitOf(a.place, a.settings),
    fitOf(b.place, b.settings),
  ];
  return (
    a.place.w === b.place.w &&
    a.place.d === b.place.d &&
    before.cols === after.cols &&
    before.rows === after.rows &&
    before.pw <= before.pd === after.pw <= after.pd
  );
};

/** How many pallets `reseat` writes for this change. */
export const toReseat = (
  before: OpenPlace,
  now: Pick<OpenPlace, "place" | "settings">,
) => (sameGrid(before, now) ? 0 : before.seats.filter((s) => s.boxed).length);

/**
 * The place has other positions than before. Its stacks stay where they stand
 * on the floor as far as there is a position, and their boxes follow the new
 * ones: pallets that come next are put between them.
 */
export async function reseat(
  ctx: TenantFunctionContext,
  before: OpenPlace,
  now: Pick<OpenPlace, "place" | "settings" | "zone"> = before,
) {
  if (!toReseat(before, now)) return;
  const columns = reseated(
    before.seats,
    fitOf(before.place, before.settings),
    fitOf(now.place, now.settings),
  );
  const seats = before.seats.map((seat) => ({
    ...seat,
    c: columns.get(seat.c) ?? seat.c,
  }));
  for (const { c, l, holdId, boxed, pallet } of seats) {
    if (!boxed) continue;
    await ctx.tenantDb.patch("finishedGoodsPlacements", holdId, {
      slot: { c, l },
      ...boxAt({ ...now, seats }, pallet, { c, l }),
      ...stamp(ctx),
    });
  }
}

/**
 * The same after a layout changed the size of a place, or took its boards
 * away. `before` is the place as it was opened ahead of that.
 */
export async function reseatPlace(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  before: OpenPlace,
) {
  if (!before.seats.length) return;
  const db = ctx.tenantDb;
  const [zone, position] = await Promise.all([
    db.getX<OpenPlace["zone"]>("storageZones", before.zone._id),
    before.position &&
      db.getX<NonNullable<OpenPlace["position"]>>(
        "storagePositions",
        before.position._id,
      ),
  ]);
  // The pallets are the same ones; reading them again would double the work.
  const place = placeOfRows(zone, position, before.place.floor);
  const open: OpenPlace = { ...before, place, zone, position };
  await seating(ctx, warehouseId).settle(open);
  const level = new Map(open.seats.map(({ holdId, l }) => [holdId, l]));
  const seats = before.seats.map((seat) => ({
    ...seat,
    l: level.get(seat.holdId) ?? seat.l,
  }));
  await reseat(ctx, { ...before, seats }, open);
}
