/**
 * Which pallets a new one would stand in front of, or on top of. The plan does
 * not say from which side a spot is filled, so whatever came first counts as
 * behind: the last one in stands nearest to the forklift.
 */
import type { BoardPallet, PlaceState, Seat } from "./board";
import { fitOf, freeSeats, hasBoards } from "./fit";

/** Positions behind each other. On a shelf every board is reached by itself. */
function laneReader({ place, settings }: PlaceState) {
  const cols = Math.max(1, fitOf(place, settings).cols);
  return ({ c, l }: Seat) =>
    hasBoards(place) ? `${c % cols}|${l}` : `${c % cols}`;
}

/**
 * The pallets that have to wait until one on this position is gone. `arrive`:
 * their place was kept, and they are put there now.
 */
export function behind(
  state: PlaceState,
  seat: Seat,
  arrive?: ReadonlySet<string>,
): BoardPallet[] {
  const laneOf = laneReader(state);
  const lane = laneOf(seat);
  return state.seats
    .filter(
      (other) =>
        (other.state === "stored" || arrive?.has(other.pallet.id)) &&
        !other.move &&
        laneOf(other) === lane,
    )
    .map(({ pallet }) => pallet);
}

/** The next free position of each lane, in the order they are filled. */
export function nextSeats(state: PlaceState): Seat[] {
  const laneOf = laneReader(state);
  const lanes = new Set<string>();
  return freeSeats(state).filter((seat) => {
    const lane = laneOf(seat);
    return !lanes.has(lane) && lanes.add(lane);
  });
}

/** How many leave before this day. On the same day nothing is in the way. */
export const soonerThan = (
  day: string,
  others: readonly (string | undefined)[],
) => others.filter((other) => other !== undefined && other < day).length;
