/**
 * What the storage map says about a spot or a pallet, for the finished-goods
 * and job-scan commands that do not go through the map. Each answers with the
 * code of a refusal, or null when nothing is in the way.
 *
 * It is here, not in `convex/stock`, because the stock commands are built on
 * finished goods and an import back would close a cycle.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "./tenantFunctions";

type Placement = Doc<"finishedGoodsPlacements">;
/** Where goods stand or will stand, as a placement or a job ticket says it. */
export type Spot = Pick<Placement, "locationId" | "supportPositionId"> &
  Pick<Partial<Placement>, "supportPalletId">;

/** Far more than pallets are ever stacked; ends a stack that loops. */
const MAX_STACK = 20;

/** The `locations` id the map keeps a spot under. */
export async function spotId(
  ctx: TenantFunctionContext,
  spot: Spot,
): Promise<Id<"locations">> {
  // A pallet on another one stands where the lowest pallet of its stack does.
  let base: Spot = spot;
  for (let level = 0; base.supportPalletId && level < MAX_STACK; level++) {
    const below = await ctx.tenantDb.get<Doc<"finishedGoodsPallets">>(
      "finishedGoodsPallets",
      base.supportPalletId,
    );
    const placement =
      below?.placementId &&
      (await ctx.tenantDb.get<Placement>(
        "finishedGoodsPlacements",
        below.placementId,
      ));
    if (!placement) break;
    base = placement;
  }
  if (!base.supportPositionId) return base.locationId;
  const position = await ctx.tenantDb.get<Doc<"storagePositions">>(
    "storagePositions",
    base.supportPositionId,
  );
  return position && !position.isDefault
    ? position.locationId
    : base.locationId;
}

/** Somebody counts the spot and asked that it stays as it is until then. */
async function countedNow(
  ctx: TenantFunctionContext,
  locationId: Id<"locations">,
) {
  // Normally none or one. Counted ones stay until their count is approved, and
  // only the newest can still wait to be counted.
  const lines = await ctx.tenantDb
    .byIndex<Doc<"stockCountLines">>(
      "stockCountLines",
      "by_orgId_locationId_active",
      [
        { field: "locationId", value: locationId },
        { field: "active", value: true },
      ],
    )
    .take(50, "desc");
  return lines.some((line) => line.still && line.status !== "COUNTED");
}

/** Why nothing may leave this spot, or come back to it, now. */
export async function leavingRefusal(ctx: TenantFunctionContext, spot: Spot) {
  return (await countedNow(ctx, await spotId(ctx, spot)))
    ? ("PLACE_BEING_COUNTED" as const)
    : null;
}

/** Why nothing new may be put on this spot. */
export async function arrivingRefusal(ctx: TenantFunctionContext, spot: Spot) {
  const locationId = await spotId(ctx, spot);
  const settings = await ctx.tenantDb
    .byIndex<Doc<"stockPlaceSettings">>(
      "stockPlaceSettings",
      "by_orgId_locationId",
      [{ field: "locationId", value: locationId }],
    )
    .unique();
  if (settings?.closedReason !== undefined) return "PLACE_CLOSED" as const;
  return (await countedNow(ctx, locationId))
    ? ("PLACE_BEING_COUNTED" as const)
    : null;
}

/**
 * A pallet on hold may be moved, but it may not leave the warehouse. One that
 * is booked leaves with its shipment, which would wait for it otherwise.
 */
export const shippingRefusal = (
  pallet: Pick<Doc<"finishedGoodsPallets">, "holdReason" | "shipmentId">,
) =>
  pallet.holdReason !== undefined
    ? ("PALLET_ON_HOLD" as const)
    : pallet.shipmentId !== undefined
      ? ("PALLET_BOOKED" as const)
      : null;
