/**
 * A planned shipment of a customer's order gets another day, another place or
 * fewer pieces. Its pallets stay booked as far as they are still wanted, so
 * nobody else can take them in between. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { stamp } from "../finishedGoods";
import { isExpired, roundPieces } from "../model/stock/shipping";
import { recordedChange } from "./command";
import { checked } from "./orderJobs";
import { seating } from "./seating";
import type { StockRefusal } from "./shared";
import { bookingsOf, freeBooked, type Booked } from "./shipmentsBooking";
import { plannedShipment, type Party } from "./shipmentsPlanning";

type Shipment = Doc<"stockShipments">;

/** Pallets that come free with a change, each with all that is on it. */
export interface Released {
  readonly productId: Id<"finishedGoodsProducts">;
  readonly buildingId: Id<"storageBuildings">;
  readonly pallets: readonly {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly pieces: number;
  }[];
}
interface Trim {
  /** The pallet of which fewer leave than were booked, if there is one. */
  readonly part?: { readonly booked: Booked; readonly pieces: number };
  readonly frees: readonly Booked[];
  readonly stays: number;
}

/** What was booked first leaves first, so the last ones come off. */
function trim(
  booked: readonly Booked[],
  productId: Id<"finishedGoodsProducts">,
  pieces: number,
): Trim {
  let need = pieces;
  let part: Trim["part"];
  const frees: Booked[] = [];
  const own = booked.filter(({ pallet }) => pallet.productId === productId);
  for (const one of own) {
    if (need <= 0) frees.push(one);
    else if (one.pieces > need) part = { booked: one, pieces: need };
    need = roundPieces(Math.max(0, need - one.pieces));
  }
  return { ...(part ? { part } : {}), frees, stays: own.length - frees.length };
}

/**
 * Whether the shipment can still be changed, and what comes free when only
 * `pieces` of what is booked stay. Writes nothing.
 */
export async function planShipment(
  ctx: TenantFunctionContext,
  {
    warehouseId,
    shipmentId,
    productId,
    pieces,
    today,
  }: {
    /** null when closing: nothing released will be booked again. */
    readonly today: string | null;
    readonly warehouseId: Id<"warehouses">;
    readonly shipmentId: Id<"stockShipments">;
    readonly productId: Id<"finishedGoodsProducts">;
    readonly pieces: number;
  },
): Promise<StockRefusal | Released> {
  const found = await plannedShipment(ctx, warehouseId, shipmentId);
  if ("written" in found) return found;
  const { frees } = trim(await bookingsOf(ctx, shipmentId), productId, pieces);
  return {
    productId,
    buildingId: found.shipment.buildingId,
    pallets: frees
      .filter(
        ({ row, pallet }) =>
          today !== null &&
          !row.byHand &&
          !pallet.holdReason &&
          !isExpired({ expires: pallet.expiresOn }, today),
      )
      .map(({ pallet }) => ({ palletId: pallet._id, pieces: pallet.quantity })),
  };
}

/** Does it. `pieces` are those that still have to leave with it. */
export const changeShipment = (
  ctx: TenantFunctionContext,
  {
    warehouseId,
    shipmentId,
    productId,
    pieces,
    leavesOn,
    to,
  }: {
    readonly warehouseId: Id<"warehouses">;
    readonly shipmentId: Id<"stockShipments">;
    readonly productId: Id<"finishedGoodsProducts">;
    readonly pieces: number;
    readonly leavesOn: string;
    readonly to: Party;
  },
) =>
  checked(
    recordedChange(ctx, warehouseId, async (inner) => {
      const found = await plannedShipment(inner, warehouseId, shipmentId);
      if ("written" in found) return found;
      const { shipment } = found;
      const { part, frees, stays } = trim(
        await bookingsOf(inner, shipmentId),
        productId,
        pieces,
      );
      await freeBooked(inner, frees, seating(inner, warehouseId));
      if (part)
        await inner.tenantDb.patch(
          "stockShipmentPallets",
          part.booked.row._id,
          {
            pieces: part.pieces,
          },
        );
      const own: Shipment["lines"][number] = {
        productId,
        unit: "PIECES",
        quantity: pieces,
      };
      await inner.tenantDb.patch("stockShipments", shipmentId, {
        to,
        leavesOn,
        lines: [
          own,
          ...shipment.lines.filter((line) => line.productId !== productId),
        ],
        ...stamp(inner),
      });
      return {
        documentId: shipmentId,
        event: {
          buildingId: shipment.buildingId,
          kind: "PLANNED",
          key: "flows.shipmentChanged",
          values: { number: shipment.number, pallets: stays },
          party: to.name,
          byOrder: true,
        },
      };
    }),
  );
