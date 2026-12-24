/**
 * What may leave, and what has to leave before something else can. The server
 * moves by these rules; the map shows them. The order is in shipping.ts.
 */
import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import { allAbove } from "./fit";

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
