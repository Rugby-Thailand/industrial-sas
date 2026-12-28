/**
 * A truck that is filled on the loading page: a shipment that is `LOADING` and
 * asks for nothing, with stops or without a plan. Who its pallets are for is
 * on their jobs. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessClock } from "../model/finishedGoods/dailyHistory";
import { isTruck } from "../model/stock/truckPlan";
import { dayOf, refused, rowOf, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
export type Load = Doc<"stockShipments">;

/** A truck of the loading page, whatever became of it. */
export async function loadOf(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly shipmentId: string;
  },
): Promise<Load | null> {
  const load = await rowOf<Load>(
    ctx,
    "stockShipments",
    args.warehouseId,
    args.shipmentId,
  );
  return load && isTruck(load) ? load : null;
}

/**
 * Two phones fill one truck. When one of them empties it, both go on with that
 * one, while it is still that day and nobody chose another building. One with
 * stops goes on until it is cancelled.
 */
export const goesOn = (
  ctx: TenantFunctionContext,
  { status, createdAt, buildingId, stops }: Load,
  chosen: { readonly buildingId: Id<"storageBuildings"> },
) =>
  stops
    ? status !== "CANCELLED"
    : status === "LOADING" ||
      (dayOf(ctx, createdAt) === dayOf(ctx) &&
        buildingId === chosen.buildingId);

/** The full stop at the truck, with the reason of the hold. */
export const onHold = ({
  code,
  holdReason = "",
}: Pick<Pallet, "code" | "holdReason">): StockRefusal =>
  refused("PALLET_ON_HOLD", { pallet: code, reason: holdReason });

/**
 * When filling began. One with stops was made when it was planned, so there
 * its first pallet tells.
 */
export const fillingSince = (
  { stops, createdAt }: Pick<Load, "stops" | "createdAt">,
  booked: readonly { readonly row: { readonly loadedAt?: number } }[],
) => {
  const times = stops ? booked.flatMap(({ row }) => row.loadedAt ?? []) : [];
  return times.length ? Math.min(...times) : createdAt;
};

/** A moment as the time of today, or else as its day. */
export const sinceText = (ctx: TenantFunctionContext, at: number) =>
  dayOf(ctx, at) === dayOf(ctx)
    ? businessClock(ctx.tenant.organization.settings.timezone, at).time
    : dayOf(ctx, at);
