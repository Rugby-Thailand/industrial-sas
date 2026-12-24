/**
 * A shipment while it is being filled in: what is asked for, which picked
 * pallets may leave, and why the others stay. The rules are the server's.
 */
import type { ShipmentPage } from "@/lib/convex/stockApi";
import type { PlaceState } from "../../../../convex/model/stock/board";
import {
  stayReason,
  type StayReason,
} from "../../../../convex/model/stock/leave";
import {
  leaveOrder,
  roundPieces,
  type LeaveRequest,
  type WantedLine,
} from "../../../../convex/model/stock/shipping";
import type { PlacedPallet } from "../data/boardStock";

export type Party = NonNullable<ShipmentPage["to"]>;

export interface DraftLine {
  /** Tells the lines apart while one has no product yet. */
  readonly key: number;
  readonly productId: string | null;
  readonly unit: WantedLine["unit"];
  /** Null: the field is empty. */
  readonly quantity: number | null;
}
export interface ShipDraft {
  readonly lines: readonly DraftLine[];
  /** Pallets somebody picked, by id. */
  readonly byHand: readonly string[];
  readonly to: Party | null;
  /** ISO day. */
  readonly leavesOn: string;
  readonly reference: string;
  /** Which version of the shipment this began with. */
  readonly rev?: number;
}

export const newLine = (key: number, productId: string | null): DraftLine => ({
  key,
  productId,
  unit: "PALLETS",
  quantity: 1,
});

/** Three decimals are kept, so 0.0001 is nothing. */
const exactly = ({ quantity }: DraftLine) =>
  Math.max(0, roundPieces(quantity ?? 0));
export const lacksAmount = (line: DraftLine) =>
  line.productId !== null && exactly(line) === 0;

/** The lines that are filled in. */
export const wantedLines = (lines: readonly DraftLine[]): WantedLine[] =>
  lines.flatMap((line) =>
    line.productId !== null && exactly(line) > 0
      ? [
          {
            productId: line.productId,
            unit: line.unit,
            quantity: exactly(line),
          },
        ]
      : [],
  );

/** A customer without a name is a field that is still empty. */
export const partyOf = (to: Party | null): Party | undefined =>
  to && (to.kind === "BUILDING" || to.customerId || to.name.trim())
    ? to
    : undefined;

type Options = Pick<LeaveRequest, "today" | "shipmentId">;

/** Refusal codes of the server for a pallet that is picked by hand. */
const REFUSED: Readonly<Record<StayReason, string>> = {
  NOT_PLACED: "PALLET_NOT_IN_A_SPOT",
  MOVING: "PALLET_BEING_MOVED",
  ON_HOLD: "PALLET_ON_HOLD",
  EXPIRED: "PALLET_EXPIRED",
  BOOKED: "PALLET_BOOKED",
  COUNTING: "PLACE_BEING_COUNTED",
};

/**
 * Why a picked pallet cannot leave with this shipment, as a refusal code.
 * Null: it can. A place that is being counted will be done before the truck
 * comes, and a pallet of this shipment may be on its way to the waiting area.
 */
export function handProblem(
  { seat }: Pick<PlacedPallet, "seat">,
  { today, shipmentId }: Options,
): string | null {
  const own = shipmentId !== undefined && seat.pallet.shipmentId === shipmentId;
  const reason = stayReason(own ? { ...seat, move: undefined } : seat, false, {
    today,
    shipmentId,
  });
  return reason && REFUSED[reason];
}

/** Why pallets of a product stay. "UNDER": another one is on top. */
type StayKind = StayReason | "UNDER";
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
      const why = stayReason(seat, counting, request) ?? "UNDER";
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
