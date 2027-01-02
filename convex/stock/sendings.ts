/**
 * The delivery notes a pallet is on. It can leave, come back and leave again,
 * so there may be several: the newest one says what became of it. Registers no
 * functions.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { arrivedOf, missingOf } from "../model/stock/arrivals";
import { whoReader } from "./byWhom";

type Dispatch = Doc<"stockDispatches">;

/** A pallet leaves, comes back and leaves again. */
const MAX_BOOKINGS = 10;
/** So many customers one truck has. */
const MAX_SENDINGS = 50;

export interface Sent {
  readonly sending: Dispatch;
  /** What it says of this pallet. */
  readonly pallet: Dispatch["pallets"][number];
}

/** The last time this pallet left, or a part of it. Null: it never did. */
export async function lastSending(
  ctx: TenantFunctionContext,
  palletId: string,
  /** Trucks it was on, the newest first, that are looked at. */
  most = MAX_BOOKINGS,
): Promise<Sent | null> {
  const bookings = await ctx.tenantDb
    .byIndex<Doc<"stockShipmentPallets">>(
      "stockShipmentPallets",
      "by_orgId_palletId_active",
      [
        { field: "palletId", value: palletId },
        { field: "active", value: false },
      ],
    )
    .take(most, "desc");
  for (const { shipmentId } of bookings) {
    const sendings = await ctx.tenantDb
      .byIndex<Dispatch>("stockDispatches", "by_orgId_shipmentId", [
        { field: "shipmentId", value: shipmentId },
      ])
      .take(MAX_SENDINGS, "desc");
    for (const sending of sendings) {
      if (sending.undoneAt !== undefined) continue;
      const pallet = sending.pallets.find((one) => one.palletId === palletId);
      if (pallet) return { sending, pallet };
    }
  }
  return null;
}

/** What somebody said of a pallet that left. Null: nobody did yet. */
export async function arrivalOf(
  ctx: TenantFunctionContext,
  { sending, pallet }: Sent,
) {
  const { arrival } = sending;
  if (!arrival) return null;
  return {
    at: arrival.at,
    by: await whoReader(ctx)(arrival, sending.to?.name),
    /** Pieces the customer got, and those that nobody knows where they are. */
    pieces: arrivedOf(pallet),
    missing: missingOf(pallet),
  };
}
