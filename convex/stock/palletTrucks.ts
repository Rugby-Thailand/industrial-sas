/** The trucks a pallet left with, as their papers say it. Registers no functions. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";

type Dispatch = Doc<"stockDispatches">;
type Booking = Doc<"stockShipmentPallets">;

/** More trucks than one pallet is ever put on. */
const MOST_TRUCKS = 100;

/** A sending with one pallet on it, as that left. */
export interface PalletTruck {
  readonly sending: Dispatch;
  readonly one: Dispatch["pallets"][number];
}

/**
 * Every sending of a pallet to somebody else, also those that were taken back.
 * Pallets share trucks, so each truck is read once.
 */
export function palletTrucks(ctx: Pick<TenantFunctionContext, "tenantDb">) {
  const db = ctx.tenantDb;
  const sendings = new Map<string, Promise<readonly Dispatch[]>>();
  const sendingsOf = (shipmentId: string) => {
    const found =
      sendings.get(shipmentId) ??
      db
        .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
          { field: "shipmentId", value: shipmentId },
        ])
        .all(1_000);
    sendings.set(shipmentId, found);
    return found;
  };
  return async (palletId: string): Promise<readonly PalletTruck[]> => {
    const bookings = await db
      // One that was taken back stands on its truck again: that is active.
      .byIndex<Booking>("stockShipmentPallets", "by_orgId_palletId_active", [
        { field: "palletId", value: palletId },
      ])
      .take(MOST_TRUCKS, "desc");
    const found: PalletTruck[] = [];
    for (const id of new Set(bookings.map(({ shipmentId }) => shipmentId)))
      for (const sending of await sendingsOf(id))
        if (!sending.transferId)
          for (const one of sending.pallets)
            if (one.palletId === palletId) found.push({ sending, one });
    return found;
  };
}
