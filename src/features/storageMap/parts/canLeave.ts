/**
 * How much of a product can leave now, from what the map has. The rules are
 * the server's.
 */
import type { PlaceState } from "../../../../convex/model/stock/board";
import {
  stayReason,
  type StayReason,
} from "../../../../convex/model/stock/leave";
import {
  nextSignOf,
  type NextSign,
} from "../../../../convex/model/stock/nextSigns";
import {
  leaveOrder,
  roundPieces,
  type LeaveRequest,
} from "../../../../convex/model/stock/shipping";
import type { BoardStock } from "../data/boardStock";

/** Why pallets of a product stay. "UNDER": another one is on top. */
type StayKind = StayReason | "UNDER" | "UNFINISHED";
export interface Leavable {
  readonly pallets: number;
  readonly pieces: number;
  /** How many cannot leave, by reason. */
  readonly stay: ReadonlyMap<StayKind, number>;
}

/** How much of a product can leave now, besides what is `taken` already. */
export function whatCanLeave(
  places: readonly PlaceState[],
  request: Omit<LeaveRequest, "dayOf">,
): Leavable {
  const { productId, taken } = request;
  const holding = places.filter(({ seats }) =>
    seats.some(({ pallet }) => pallet.productId === productId),
  );
  // Only how many matters here, not which one leaves first.
  const order = leaveOrder(holding, { ...request, dayOf: () => request.today });
  const leaving = new Set(order.map(({ seat }) => seat.pallet.id));
  const stay = new Map<StayKind, number>();
  for (const { seats, counting } of holding)
    for (const seat of seats) {
      const { id } = seat.pallet;
      if (
        seat.pallet.productId !== productId ||
        seat.state === "target" ||
        leaving.has(id) ||
        taken?.has(id)
      )
        continue;
      const why =
        stayReason(seat, counting, request) ??
        (nextSignOf(request.unfinished ?? [], seat.pallet)
          ? "UNFINISHED"
          : "UNDER");
      stay.set(why, (stay.get(why) ?? 0) + 1);
    }
  return {
    pallets: order.length,
    pieces: roundPieces(
      order.reduce((sum, { seat }) => sum + seat.pallet.pieces, 0),
    ),
    stay,
  };
}

/** What a list and the page of a shipment know of what it misses. */
export interface ShortShipment {
  readonly id: string;
  readonly short: readonly {
    readonly product: { readonly productId: string };
    readonly unit: "PALLETS" | "PIECES";
  }[];
  /** Products with a pallet that leaves only in part. */
  readonly parts: readonly string[];
}

/** Would "Add what came in" find something? */
export function canFill(
  { places, loose }: Pick<BoardStock, "places" | "loose">,
  { id, short, parts }: ShortShipment,
  today: string,
  /** The signs that hold a pallet back from this customer. */
  unfinished: readonly NextSign[] = [],
) {
  if (!short.length) return false;
  const booked = new Set(
    places.flatMap(({ seats }) =>
      seats.flatMap(({ pallet }) =>
        pallet.shipmentId === id ? [pallet.id] : [],
      ),
    ),
  );
  return short.some(
    ({ product: { productId }, unit }) =>
      // The rest of a pallet that leaves only in part.
      (unit === "PIECES" && parts.includes(productId)) ||
      whatCanLeave(places, {
        ...{ productId, shipmentId: id, today, taken: booked, unfinished },
      }).pallets > 0 ||
      loose.some(
        (seat) =>
          seat.pallet.productId === productId &&
          seat.pallet.shipmentId === undefined &&
          !stayReason(seat, false, { today }) &&
          !nextSignOf(unfinished, seat.pallet),
      ),
  );
}
