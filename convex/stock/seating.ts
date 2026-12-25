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
import type { PlaceSettings, Seat } from "../model/stock/board";
import {
  fitOf,
  freeSeats,
  hasBoards,
  levelHeight,
  reseated,
  seatOrigin,
} from "../model/stock/fit";
import {
  activeMove,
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

  /** The box a pallet fills on one position of a place, for older readers. */
  const boxAt = (open: OpenPlace, pallet: Pallet, seat: Seat) => {
    const { place, settings, zone, seats } = open;
    const fit = fitOf(place, settings);
    const load = { w: pallet.widthMm, d: pallet.lengthMm, h: pallet.heightMm };
    const w = load.w ?? fit.pw;
    const d = load.d ?? fit.pd;
    const across = w <= d === fit.pw <= fit.pd;
    const at = seatOrigin(place, fit, seat.c);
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
      widthMm: across ? w : d,
      depthMm: across ? d : w,
      heightMm: load.h ?? Math.round(levelHeight(place, fit)),
      rotation: across ? (0 as const) : (90 as const),
      supportPalletId: on?.pallet.id as Id<"finishedGoodsPallets"> | undefined,
    };
  };

  const hold = async (
    open: OpenPlace,
    pallet: Pallet,
    seat: Seat,
    status: "RESERVED" | "STORED",
    options: StoreOptions = {},
    target = false,
  ) => {
    const { place, zone, position } = open;
    const { supportPalletId, ...box } = boxAt(open, pallet, seat);
    const positionCode = `${place.code}-${seat.c + 1}-${seat.l + 1}`;
    const id = await db.insert("finishedGoodsPlacements", {
      warehouseId,
      palletId: pallet._id,
      buildingId: zone.buildingId,
      floorId: zone.floorId,
      zoneId: zone._id,
      locationId: zone.locationId,
      // The older pages know an area's default position as the area itself.
      ...(position && !position.isDefault
        ? { supportPositionId: position._id }
        : {}),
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
      pallet: palletRowOf(pallet),
      state: status === "STORED" ? "stored" : target ? "target" : "reserved",
    });
    return id as Id<"finishedGoodsPlacements">;
  };

  const release = async (placement: Placement) => {
    await db.patch("finishedGoodsPlacements", placement._id, {
      status: "RELEASED",
      ...stamp(ctx),
    });
    const open = await places.openFor(placement);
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
     * come down, unless the gap is on a shelf. `changed` is a place that may
     * have gaps for another reason.
     */
    async settle(changed?: OpenPlace) {
      if (changed) left.add(changed);
      for (const open of left) {
        if (hasBoards(open.place)) continue;
        const columns = new Map<number, typeof open.seats>();
        for (const seat of open.seats)
          if (seat.state !== "target")
            columns.set(seat.c, [...(columns.get(seat.c) ?? []), seat]);
        for (const column of columns.values()) {
          column.sort((a, b) => a.l - b.l);
          for (const [l, seat] of column.entries()) {
            if (seat.l === l) continue;
            open.seats = open.seats.map((s) =>
              s.holdId === seat.holdId ? { ...s, l } : s,
            );
            if (!seat.boxed) continue;
            const pallet = await db.getX<Pallet>(
              "finishedGoodsPallets",
              seat.pallet.id,
            );
            const { zMm, supportPalletId } = boxAt(open, pallet, {
              c: seat.c,
              l,
            });
            await db.patch("finishedGoodsPlacements", seat.holdId, {
              slot: { c: seat.c, l },
              zMm,
              supportPalletId,
              ...stamp(ctx),
            });
          }
        }
      }
      left.clear();
    },
  };
}
export type Seating = ReturnType<typeof seating>;

/** Fewer positions than before: the stacks move up to the ones that are left. */
export async function reseat(
  ctx: TenantFunctionContext,
  { place, seats, zone }: Pick<OpenPlace, "place" | "seats" | "zone">,
  settings: PlaceSettings,
) {
  const fit = fitOf(place, settings);
  const columns = reseated(seats, fit);
  for (const { c, l, holdId, boxed } of seats) {
    const column = columns.get(c);
    if (column === undefined || column === c || !boxed) continue;
    const at = seatOrigin(place, fit, column);
    await ctx.tenantDb.patch("finishedGoodsPlacements", holdId, {
      slot: { c: column, l },
      xMm: at.x + place.x - zone.xMm,
      yMm: at.y + place.y - zone.yMm,
      ...stamp(ctx),
    });
  }
}

/** The same after a layout made a place smaller, or took its boards away. */
export async function reseatPlace(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  locationId: string,
) {
  const seats = seating(ctx, warehouseId);
  const open = await seats.places.open(locationId);
  if (!open) return;
  await seats.settle(open);
  await reseat(ctx, open, open.settings);
}
