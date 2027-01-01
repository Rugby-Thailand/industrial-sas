/**
 * What leaves for a shipment: the order goods leave in, which pallets are
 * booked for its lines, what is short, and what may be loaded next.
 */
import type { IsoDate } from "../hr/calendar";
import type { PlaceState, SeatedPallet } from "./board";
import { above, allAbove, hasBoards } from "./fit";
import { isExpired } from "./leave";
import { nextSignOf, type NextSign } from "./nextSigns";

export { isExpired };

/** One product of a shipment: whole pallets, or a number of pieces. */
export interface WantedLine<P extends string = string> {
  readonly productId: P;
  readonly unit: "PALLETS" | "PIECES";
  readonly quantity: number;
}

/** Pieces may be fractions of a unit; three decimals are kept. */
export const roundPieces = (pieces: number) =>
  Math.round(pieces * 1_000) / 1_000 + 0;

/**
 * What leaves first: the earlier best-before day, else the earlier arrival.
 * Both are days, so goods with and without a date can be compared.
 */
export const leavesAt = (
  pallet: { readonly expires?: string | undefined; readonly since: number },
  dayOf: (at: number) => IsoDate,
) => pallet.expires ?? dayOf(pallet.since);

export interface LeaveRequest {
  readonly productId: string;
  /** Its own pallets may be booked again. */
  readonly shipmentId?: string | undefined;
  readonly today: IsoDate;
  readonly dayOf: (at: number) => IsoDate;
  /** Pallets that leave anyway, so what stands below them can follow. */
  readonly taken?: ReadonlySet<string> | undefined;
  /**
   * The signs of machines that hold a pallet back. Given only for goods that
   * go to a customer: see `nextSigns.ts`.
   */
  readonly unfinished?: readonly NextSign[] | undefined;
  /** Pallets that stay where they are, and what is below them with them. */
  readonly stays?: ReadonlySet<string> | undefined;
}

export interface Leaving {
  readonly place: PlaceState;
  readonly seat: SeatedPallet;
  readonly rank: IsoDate;
}

/** May this pallet leave now, apart from what stands on it? */
function mayLeave(
  { pallet, move }: SeatedPallet,
  { productId, shipmentId, today, unfinished = [], stays }: LeaveRequest,
) {
  const own = shipmentId !== undefined && pallet.shipmentId === shipmentId;
  return (
    !stays?.has(pallet.id) &&
    // One that is on the plan already stays on it, and stops the truck.
    (own || !nextSignOf(unfinished, pallet)) &&
    pallet.productId === productId &&
    pallet.hold === undefined &&
    !isExpired(pallet, today) &&
    (own || (pallet.shipmentId === undefined && !move)) &&
    move !== "moving"
  );
}

/**
 * Every pallet of a product that can leave, in the order it should. Only the
 * top of a stack can leave; when it does, the next one below counts. A place
 * that is being counted stays as it is, and so does a stack that something is
 * still on its way to.
 */
export function leaveOrder(
  places: readonly PlaceState[],
  request: LeaveRequest,
): Leaving[] {
  const stacks: Leaving[][] = [];
  for (const place of places) {
    if (place.counting) continue;
    const columns = new Map<string, SeatedPallet[]>();
    for (const seat of place.seats) {
      const key = stackOf({ place, seat });
      columns.set(key, [...(columns.get(key) ?? []), seat]);
    }
    for (const column of columns.values()) {
      if (column.some((seat) => seat.state !== "stored")) continue;
      const stack: Leaving[] = [];
      for (const seat of column.sort((a, b) => b.l - a.l)) {
        if (request.taken?.has(seat.pallet.id)) continue;
        if (!mayLeave(seat, request)) break;
        stack.push({
          place,
          seat,
          rank: leavesAt(seat.pallet, request.dayOf),
        });
      }
      if (stack.length) stacks.push(stack);
    }
  }
  const order: Leaving[] = [];
  const next = stacks.map(() => 0);
  for (;;) {
    let best = -1;
    for (const [i, stack] of stacks.entries()) {
      const top = stack[next[i]!];
      if (!top) continue;
      if (best < 0 || top.rank < stacks[best]![next[best]!]!.rank) best = i;
    }
    if (best < 0) return order;
    order.push(stacks[best]![next[best]!++]!);
  }
}

/** Seats with the same one stand on each other. */
export const stackOf = ({ place, seat }: Pick<Leaving, "place" | "seat">) =>
  [place.place.id, seat.c, ...(hasBoards(place.place) ? [seat.l] : [])].join(
    "|",
  );

/** A pallet for a line. `pieces` is set when only a part of it leaves. */
export interface Picked<T> {
  readonly item: T;
  readonly pieces?: number;
}

/** Pallets of which no part may leave, and what stands on each other. */
export interface OnlyWhole<T> {
  readonly is: (item: T) => boolean;
  readonly stack: (item: T) => string;
}

/**
 * Takes pallets for one line. Pieces: whole pallets until the rest is less
 * than a pallet, then a part of the next one. `short` is what is missing. One
 * that only goes whole is left out when it has more, with what is below it:
 * then `tooMuch` is the first of those.
 */
export function pickFor<T>(
  line: Pick<WantedLine, "unit" | "quantity">,
  order: readonly T[],
  piecesOn: (item: T) => number,
  whole?: OnlyWhole<T>,
): {
  readonly picked: Picked<T>[];
  readonly short: number;
  readonly tooMuch?: T;
} {
  if (line.unit === "PALLETS") {
    const picked = order.slice(0, line.quantity).map((item) => ({ item }));
    return { picked, short: line.quantity - picked.length };
  }
  const picked: Picked<T>[] = [];
  let left = line.quantity;
  let tooMuch: { readonly tooMuch: T } | undefined;
  const stays = new Set<string>();
  for (const item of order) {
    if (left <= 0) break;
    if (whole && stays.has(whole.stack(item))) continue;
    const pieces = piecesOn(item);
    if (pieces > left && whole?.is(item)) {
      stays.add(whole.stack(item));
      tooMuch ??= { tooMuch: item };
      continue;
    }
    picked.push(pieces > left ? { item, pieces: left } : { item });
    left = roundPieces(left - Math.min(pieces, left));
  }
  return { picked, short: left, ...tooMuch };
}

/** A pallet booked for a shipment, as the lines count it. */
export interface BookedPallet {
  readonly productId: string;
  /** What leaves: all of the pallet, or a part. */
  readonly pieces: number;
  /** Picked by a person: it does not count for a line. */
  readonly byHand: boolean;
}

/**
 * What lines still miss with these pallets, without the lines that are
 * complete. The same sum gives what is left of a shipment after a part left.
 */
export function shortOf<P extends string>(
  lines: readonly WantedLine<P>[],
  booked: readonly BookedPallet[],
): WantedLine<P>[] {
  return lines.flatMap((line) => {
    const mine = booked.filter(
      (pallet) => !pallet.byHand && pallet.productId === line.productId,
    );
    const has =
      line.unit === "PALLETS"
        ? mine.length
        : mine.reduce((sum, pallet) => sum + pallet.pieces, 0);
    const quantity = roundPieces(line.quantity - has);
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
}

/** Is more booked for a line than it asks for? By hand comes on top of it. */
export const asksForLess = <P extends string>(
  lines: readonly WantedLine<P>[],
  booked: readonly (BookedPallet & { readonly productId: P })[],
) =>
  lines.some(({ productId, unit, quantity }) => {
    const mine = booked.filter(
      (pallet) => !pallet.byHand && pallet.productId === productId,
    );
    const has =
      unit === "PALLETS"
        ? mine.length
        : roundPieces(mine.reduce((sum, { pieces }) => sum + pieces, 0));
    return has > quantity;
  });

/**
 * The lines after a pallet was taken off a shipment. Kept short: the shipment
 * still asks for it. Not allowed to be short: it asks for that much less.
 */
export function linesWithout<P extends string>(
  lines: readonly WantedLine<P>[],
  pallet: BookedPallet & { readonly productId: P },
  short: "KEEP" | "BLOCK",
): WantedLine<P>[] {
  const { productId, pieces, byHand } = pallet;
  if (short === "BLOCK") return shortOf(lines, [pallet]);
  // A line already asks for it; one picked by hand was not in any line.
  if (!byHand) return [...lines];
  if (!lines.some((line) => line.productId === productId))
    return [...lines, { productId, unit: "PALLETS", quantity: 1 }];
  return lines.map((line) =>
    line.productId === productId
      ? {
          ...line,
          quantity: roundPieces(
            line.quantity + (line.unit === "PALLETS" ? 1 : pieces),
          ),
        }
      : line,
  );
}

/** What stands on a pallet and does not leave before it. */
export const blockedBy = (
  state: PlaceState,
  seat: SeatedPallet,
  leaves: ReadonlySet<string>,
) => {
  const next = above(state, seat);
  if (next && !leaves.has(next.pallet.id)) return next.pallet;
  return allAbove(state, seat).find(({ pallet }) => !leaves.has(pallet.id))
    ?.pallet;
};

/**
 * Pallets that cannot stay loaded when this one is put back: it stands on
 * them again.
 */
export const alsoUnloaded = (state: PlaceState, seat: SeatedPallet) =>
  hasBoards(state.place)
    ? [seat.pallet.id]
    : state.seats
        .filter((other) => other.c === seat.c && other.l <= seat.l)
        .map((other) => other.pallet.id);

/**
 * The order to fetch pallets in: floor by floor and place by place as the
 * plan lists them, and every stack from the top.
 */
export const pickingOrder = <
  T extends {
    readonly floor: number;
    readonly turn: number;
    readonly place: string;
    readonly c: number;
    readonly l: number;
  },
>(
  stops: readonly T[],
) =>
  [...stops].sort(
    (a, b) =>
      a.floor - b.floor ||
      a.turn - b.turn ||
      (a.place < b.place ? -1 : a.place > b.place ? 1 : 0) ||
      a.c - b.c ||
      b.l - a.l,
  );
