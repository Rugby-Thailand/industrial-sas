/**
 * From stored rows to a place with its pallets. The server and the map use
 * the same steps, so a pallet stands on the same position for both.
 */
import {
  type BoardPallet,
  type BoardPlace,
  type PlaceSettings,
  type PlaceState,
  type Seat,
  type SeatedPallet,
} from "./board";
import { fitOf, seatsFor } from "./fit";

/** A place held for a pallet: it stands there, or the place is kept free. */
export interface HoldRow {
  /** The `finishedGoodsPlacements` id. */
  readonly id: string;
  readonly palletId: string;
  readonly zoneId: string;
  readonly stored: boolean;
  /** Set when the area has exact positions: the one it stands on. */
  readonly positionId?: string | undefined;
  readonly slot?: Seat | undefined;
  /** Older rows only: the corner inside the area, and the pallet below. */
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly z?: number | undefined;
  readonly onPalletId?: string | undefined;
}

export interface PalletRow extends BoardPallet {
  /** The hold that counts as its place now. */
  readonly holdId?: string | undefined;
  readonly move?: "planned" | "moving" | undefined;
}

export interface HeldSeat extends SeatedPallet {
  readonly holdId: string;
  /** False for a pallet that was only scanned into the area, without a box. */
  readonly boxed: boolean;
}

/** Everything that stands in one place or is kept free there. */
export function seatsOf(
  place: BoardPlace,
  settings: PlaceSettings,
  holds: readonly HoldRow[],
  pallets: ReadonlyMap<string, PalletRow>,
): HeldSeat[] {
  if (!holds.length) return [];
  const standing = new Map(
    holds.filter((h) => h.stored).map((h) => [h.palletId, h.id]),
  );
  const seats = seatsFor(
    place,
    fitOf(place, settings),
    holds.map((h) => ({
      key: h.id,
      slot: h.slot,
      x: h.x,
      y: h.y,
      z: h.z,
      on: h.onPalletId === undefined ? undefined : standing.get(h.onPalletId),
    })),
  );
  return holds
    .flatMap((hold): HeldSeat[] => {
      const pallet = pallets.get(hold.palletId);
      const seat = seats.get(hold.id);
      if (!pallet || !seat) return [];
      return [
        {
          ...seat,
          holdId: hold.id,
          boxed: hold.slot !== undefined || hold.x !== undefined,
          pallet,
          state: hold.stored
            ? "stored"
            : pallet.holdId === hold.id
              ? "reserved"
              : "target",
          ...(hold.stored && pallet.move ? { move: pallet.move } : {}),
        },
      ];
    })
    .sort((a, b) => a.c - b.c || a.l - b.l);
}

/** The holds of one place: by its area, or by its exact position. */
export const holdsOf = (
  place: Pick<BoardPlace, "zoneId" | "positionId">,
  exact: boolean,
  holds: readonly HoldRow[],
) =>
  holds.filter(
    (hold) =>
      hold.zoneId === place.zoneId &&
      (!exact || hold.positionId === place.positionId),
  );

export interface SeatProblem {
  readonly code: "TAKEN" | "NOTHING_BELOW" | "NO_LONGER_FITS";
  readonly place: string;
}

/** After going back: does every pallet still have its own position? */
export function seatProblem(
  state: PlaceState & { readonly seats: readonly HeldSeat[] },
  /** The holds that going back wrote. */
  changed: ReadonlySet<string>,
): SeatProblem | null {
  const { place, settings, seats } = state;
  const taken = new Map<string, HeldSeat>();
  for (const seat of seats) {
    const at = `${seat.c}|${seat.l}`;
    if (taken.has(at)) return { code: "TAKEN", place: place.code };
    taken.set(at, seat);
  }
  if (place.use === "shelf") return null;
  for (const seat of seats) {
    if (!seat.l || seat.state === "target") continue;
    const below = taken.get(`${seat.c}|${seat.l - 1}`);
    // Somebody may confirm the upper of two reserved pallets first. That gap
    // was there before, unless one of the two went back just now.
    const gap =
      seat.state === "stored" &&
      below?.state !== "stored" &&
      (changed.has(seat.holdId) || changed.has(below?.holdId ?? ""));
    if (!below || gap) return { code: "NOTHING_BELOW", place: place.code };
  }
  const fit = fitOf(place, settings);
  return seats.some(({ c, l }) => c >= fit.cols * fit.rows || l >= fit.up)
    ? { code: "NO_LONGER_FITS", place: place.code }
    : null;
}
