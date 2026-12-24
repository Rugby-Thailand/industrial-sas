/**
 * What leaves first, and what has to leave before something else can. Goods
 * with a best-before date go by that date, the others by the day they came.
 * The server books and moves by these rules; the map shows them.
 */
import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import { allAbove, hasBoards } from "./fit";

const DAY_MS = 86_400_000;
const dayNumber = (isoDay: string) =>
  Math.round(Date.parse(`${isoDay}T00:00:00Z`) / DAY_MS);

/** Whole days until it expires, below zero when it has. Null: no date. */
export const daysLeft = (
  { expires }: Pick<BoardPallet, "expires">,
  today: string,
) => (expires === undefined ? null : dayNumber(expires) - dayNumber(today));

/** Its best-before day is before today. On the day itself it may still leave. */
export const isExpired = (
  { expires }: Pick<BoardPallet, "expires">,
  today: string,
) => expires !== undefined && expires < today;

/** The lowest leaves first. Only to compare pallets of one product. */
export const leaveRank = ({
  expires,
  since,
}: Pick<BoardPallet, "expires" | "since">) =>
  expires === undefined ? Math.floor(since / DAY_MS) : dayNumber(expires);

export type StayReason =
  | "ON_HOLD"
  | "BOOKED"
  | "MOVING"
  | "EXPIRED"
  /** Somebody is counting its place. */
  | "COUNTING"
  /** It is not on its place yet. */
  | "NOT_PLACED";

export interface LeaveOptions {
  /** ISO day. */
  readonly today: string;
  /** Pallets booked for this shipment count as free. */
  readonly shipmentId?: string | undefined;
}

/** Why a pallet may not leave, whatever stands on it. Null: it may. */
export function stayReason(
  { pallet, state, move }: Pick<SeatedPallet, "pallet" | "state" | "move">,
  counting: boolean | undefined,
  { today, shipmentId }: LeaveOptions,
): StayReason | null {
  if (state !== "stored") return "NOT_PLACED";
  if (move) return "MOVING";
  if (counting) return "COUNTING";
  if (pallet.hold !== undefined) return "ON_HOLD";
  if (pallet.shipmentId && pallet.shipmentId !== shipmentId) return "BOOKED";
  return isExpired(pallet, today) ? "EXPIRED" : null;
}

export interface LeavingPallet {
  readonly pallet: BoardPallet;
  readonly placeId: string;
}

/**
 * The pallets of a product that can leave, in the order they should. Only the
 * top of a stack can go; once it is taken the next one below counts. A stack
 * with something reserved in it is left alone. The same rank keeps the order
 * of the places.
 */
export function leavingFirst(
  states: Iterable<PlaceState>,
  productId: string,
  count: number,
  options: LeaveOptions,
): LeavingPallet[] {
  interface Stack {
    readonly state: PlaceState;
    /** Bottom first. */
    readonly seats: SeatedPallet[];
    readonly order: number;
  }
  /** Stacks by the pallet on top, the first to leave last. */
  const tops: Stack[] = [];
  const rankOf = (stack: Stack) => leaveRank(stack.seats.at(-1)!.pallet);
  const add = (stack: Stack) => {
    const top = stack.seats.at(-1);
    if (top?.pallet.productId !== productId) return;
    if (stayReason(top, stack.state.counting, options)) return;
    const rank = leaveRank(top.pallet);
    let low = 0;
    let high = tops.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const other = tops[middle]!;
      const later = rankOf(other) - rank || other.order - stack.order;
      if (later > 0) low = middle + 1;
      else high = middle;
    }
    tops.splice(low, 0, stack);
  };

  let order = 0;
  for (const state of states) {
    if (!state.seats.some((seat) => seat.pallet.productId === productId))
      continue;
    const boards = hasBoards(state.place);
    const stacks = new Map<string, SeatedPallet[]>();
    for (const seat of state.seats) {
      const key = boards ? `${seat.c}|${seat.l}` : `${seat.c}`;
      stacks.set(key, [...(stacks.get(key) ?? []), seat]);
    }
    for (const seats of stacks.values())
      if (seats.every((seat) => seat.state === "stored"))
        add({
          state,
          seats: seats.sort((a, b) => a.l - b.l),
          order: order++,
        });
  }

  const leaving: LeavingPallet[] = [];
  while (leaving.length < count && tops.length) {
    const stack = tops.pop()!;
    const { pallet } = stack.seats.pop()!;
    leaving.push({ pallet, placeId: stack.state.place.id });
    add(stack);
  }
  return leaving;
}

export interface Blocked {
  readonly pallet: BoardPallet;
  /** Stands on it and stays, so it has to go first. */
  readonly top: BoardPallet;
}

/**
 * The first of these pallets that cannot be taken away because another one,
 * which is not taken along, stands on it. A place kept free above it, or a
 * pallet somebody already picked up, does not hold it down. `planning`: what
 * is on top may also have a planned move, as it will be gone by then.
 */
export function blockedBy(
  states: Iterable<PlaceState>,
  taken: ReadonlySet<string>,
  planning = false,
): Blocked | null {
  const staysOn = ({ state, move, pallet }: SeatedPallet) =>
    state === "stored" &&
    move !== "moving" &&
    !(planning && move) &&
    !taken.has(pallet.id);
  for (const state of states)
    for (const seat of state.seats) {
      if (seat.state !== "stored" || !taken.has(seat.pallet.id)) continue;
      const top = allAbove(state, seat).reverse().find(staysOn);
      if (top) return { pallet: seat.pallet, top: top.pallet };
    }
  return null;
}
