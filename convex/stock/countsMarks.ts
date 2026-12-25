/** Checks what somebody says stands in a place while counting it. */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { measured } from "../model/finishedGoods/placement";
import { differs, roomForFound } from "../model/stock/counting";
import { above } from "../model/stock/fit";
import { markCounted } from "./countsPosting";
import { buildingWith } from "./handlingPallets";
import { countOf, type Count, type CountLine } from "./countsReads";
import {
  activeCountLines,
  activeMove,
  openPlaces,
  type OpenPlace,
  type Places,
} from "./places";
import { refused, rowOf, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;

/** Why a pallet cannot be noted as found in this place. */
export async function foundProblem(
  ctx: TenantFunctionContext,
  places: Places,
  open: OpenPlace,
  id: Id<"finishedGoodsPallets">,
): Promise<StockRefusal | null> {
  const row = await rowOf<Pallet>(
    ctx,
    "finishedGoodsPallets",
    open.zone.warehouseId,
    id,
  );
  if (!row) return refused("PALLET_NOT_FOUND");
  const pallet = row.code;
  if (row.retiredAt !== undefined && row.retirementKind !== "MISSING")
    return refused("PALLET_GONE", { pallet });
  if (row.transferId) return refused("PALLET_ON_THE_WAY", { pallet });
  if (await activeMove(ctx, id)) return refused("PALLET_MOVING", { pallet });
  if (!measured(row)) return refused("PALLET_NOT_MEASURED", { pallet });
  const placement =
    row.retiredAt === undefined && row.placementId
      ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          row.placementId,
        )
      : null;
  const building =
    row.retiredAt === undefined && buildingWith({ pallet: row, placement });
  // Its pieces are in the numbers of that building until they are sent.
  if (building && building !== open.zone.buildingId) {
    const other = await ctx.tenantDb.getX<Doc<"storageBuildings">>(
      "storageBuildings",
      building,
    );
    return refused("FOUND_IN_OTHER_BUILDING", { pallet, building: other.name });
  }
  if (placement?.status !== "STORED") return null;
  const from = await places.openFor(placement);
  const seat = from?.seats.find(
    (item) => item.state === "stored" && item.pallet.id === id,
  );
  const top = from && seat && above(from, seat);
  return top
    ? refused("FOUND_UNDER_ANOTHER", {
        pallet,
        top: top.pallet.code,
        place: from.place.code,
      })
    : null;
}

/** Is there a position for everything that was found? */
export function roomProblem(
  open: OpenPlace,
  missing: readonly string[],
  found: readonly string[],
): StockRefusal | null {
  // A place kept free here for a pallet is its own.
  const coming = found.filter(
    (id) => !open.seats.some((seat) => seat.pallet.id === id),
  );
  return coming.length && !roomForFound(open, missing, coming.length)
    ? refused("PLACE_FULL", { place: open.place.code })
    : null;
}

/** The place of an open count that somebody stands in front of. */
export async function lineToCount(
  ctx: TenantFunctionContext,
  args: {
    warehouseId: Id<"warehouses">;
    countId: Id<"stockCounts">;
    locationId: Id<"locations">;
  },
) {
  const count = await countOf(ctx, args);
  if (!count) return refused("COUNT_NOT_FOUND");
  if (count.status !== "OPEN")
    return refused("COUNT_NOT_OPEN", { number: count.number });
  const line = (await activeCountLines(ctx, args.locationId)).find(
    ({ countId }) => countId === count._id,
  );
  const places = openPlaces(ctx, args.warehouseId);
  const place = line && (await places.open(args.locationId));
  if (!place) return refused("PLACE_NOT_IN_COUNT", { number: count.number });
  if (line.status === "COUNTED")
    return refused("COUNTED_ALREADY", { place: place.place.code });
  return { count, line, places, place, code: place.place.code };
}

type Marks = Pick<CountLine, "expected" | "missing" | "found"> &
  Partial<Pick<CountLine, "firstNumber" | "reason">>;

export async function saveLine(
  ctx: TenantFunctionContext,
  count: Count,
  line: CountLine,
  marks: Marks,
) {
  const now = Date.now();
  const counted = {
    ...marks,
    status: "COUNTED" as const,
    countedAt: now,
    countedByUserId: ctx.tenant.actor._id,
  };
  await ctx.tenantDb.patch("stockCountLines", line._id, counted);
  await ctx.tenantDb.patch("stockCounts", count._id, {
    counted: count.counted + 1,
    ...stamp(ctx),
  });
  // A place that is as listed needs no approval, so it is counted from now on.
  if (!differs(marks)) await markCounted(ctx, { ...line, ...counted }, now);
}
