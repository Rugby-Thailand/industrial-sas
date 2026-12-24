/**
 * Which pallets can be ticked in a spot. A stack is taken from the top: what
 * stands on a pallet goes with it, and is ticked first.
 */
import type {
  BoardPallet,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import { allAbove, hasBoards } from "../../../../convex/model/stock/fit";

export type PickProblem =
  | { readonly code: "RESERVED" | "MOVING" | "COUNTING" }
  /** This one stands on it, or a place is kept free above it. */
  | { readonly code: "UNDER"; readonly pallet: BoardPallet };

/** Why a pallet cannot be ticked now. Null: it can. */
export function pickProblem(
  state: PlaceState,
  seat: SeatedPallet,
  picked: ReadonlySet<string>,
): PickProblem | null {
  if (seat.state !== "stored") return { code: "RESERVED" };
  if (seat.move) return { code: "MOVING" };
  if (state.counting) return { code: "COUNTING" };
  // The highest one that stays is the one to deal with first.
  const top = allAbove(state, seat).find(
    ({ pallet, state: standing }) =>
      standing !== "stored" || !picked.has(pallet.id),
  );
  return top ? { code: "UNDER", pallet: top.pallet } : null;
}
export const canPick = (
  state: PlaceState,
  seat: SeatedPallet,
  picked: ReadonlySet<string>,
) => pickProblem(state, seat, picked) === null;

const seatOf = (state: PlaceState, palletId: string) =>
  state.seats.find(
    (seat) => seat.pallet.id === palletId && seat.state !== "target",
  );

/**
 * Ticks a pallet, or takes its tick away together with those of the pallets
 * below it. The answer is the same set when it cannot be ticked.
 */
export function togglePicked(
  state: PlaceState,
  palletId: string,
  picked: ReadonlySet<string>,
): ReadonlySet<string> {
  const seat = seatOf(state, palletId);
  if (!seat) return picked;
  if (!picked.has(palletId))
    return canPick(state, seat, picked)
      ? new Set([...picked, palletId])
      : picked;
  const next = new Set(picked);
  for (const other of state.seats)
    if (
      other === seat ||
      (!hasBoards(state.place) && other.c === seat.c && other.l < seat.l)
    )
      next.delete(other.pallet.id);
  return next;
}

/** Ticks every pallet that can be, from the top of each stack down. */
export function pickAll(
  state: PlaceState,
  picked: ReadonlySet<string>,
  wanted: (pallet: BoardPallet) => boolean = () => true,
): ReadonlySet<string> {
  const next = new Set(picked);
  for (const seat of [...state.seats].sort((a, b) => b.l - a.l))
    if (wanted(seat.pallet) && canPick(state, seat, next))
      next.add(seat.pallet.id);
  return next;
}

/**
 * What stands on a pallet, the highest first. None when one of them is not
 * there yet or is being moved: that has to be finished first.
 */
export function movableAbove(
  state: PlaceState,
  seat: SeatedPallet,
): readonly BoardPallet[] {
  const above = allAbove(state, seat);
  return above.some((other) => other.state !== "stored" || other.move)
    ? []
    : above.map(({ pallet }) => pallet);
}
