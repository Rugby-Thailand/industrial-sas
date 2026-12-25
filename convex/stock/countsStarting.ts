/** Opening a count and putting places in it. */
import type { Doc, Id } from "../_generated/dataModel";
import { created, stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { Count } from "./countsReads";
import { activeCountLines } from "./places";
import { nextNumbers, refused, rowOf, type StockRefusal } from "./shared";

interface NewCount {
  readonly buildingId: Id<"storageBuildings">;
  readonly scope: Count["scope"];
  readonly blind: boolean;
  readonly still: boolean;
}

export async function openCount(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  input: NewCount,
) {
  const [number] = await nextNumbers(ctx, warehouseId, "COUNT");
  const id = await ctx.tenantDb.insert("stockCounts", {
    warehouseId,
    number: number!,
    status: "OPEN",
    ...input,
    places: 0,
    counted: 0,
    ...created(ctx),
  });
  return ctx.tenantDb.getX<Count>("stockCounts", id);
}

export async function addLines(
  ctx: TenantFunctionContext,
  count: Count,
  locationIds: readonly Id<"locations">[],
) {
  for (const [i, locationId] of locationIds.entries())
    await ctx.tenantDb.insert("stockCountLines", {
      warehouseId: count.warehouseId,
      buildingId: count.buildingId,
      countId: count._id,
      locationId,
      order: count.places + i,
      status: "WAITING",
      active: true,
      still: count.still,
      expected: [],
      missing: [],
      found: [],
    });
  await ctx.tenantDb.patch("stockCounts", count._id, {
    places: count.places + locationIds.length,
    ...stamp(ctx),
  });
}

/**
 * A place is counted by one count at a time. Once it is counted another one
 * may start, but `joins`, the count it should be added to, has it already.
 */
export async function countedElsewhere(
  ctx: TenantFunctionContext,
  locationId: Id<"locations">,
  joins?: string,
) {
  const line = (await activeCountLines(ctx, locationId)).find(
    ({ status, countId }) => status !== "COUNTED" || countId === joins,
  );
  return line ? ctx.tenantDb.getX<Count>("stockCounts", line.countId) : null;
}

export async function placesProblem(
  ctx: TenantFunctionContext,
  args: { warehouseId: string; buildingId: string; countId?: string },
  locationIds: readonly Id<"locations">[],
): Promise<StockRefusal | null> {
  for (const id of locationIds) {
    const place = await rowOf<Doc<"locations">>(
      ctx,
      "locations",
      args.warehouseId,
      id,
    );
    if (!place) return refused("PLACE_NOT_FOUND");
    if (place.buildingId !== args.buildingId)
      return refused("PLACE_ELSEWHERE", { place: place.code });
    if (place.status !== "ACTIVE")
      return refused("PLACE_NOT_IN_USE", { place: place.code });
    const other = await countedElsewhere(ctx, id, args.countId);
    if (other)
      return refused("IN_ANOTHER_COUNT", {
        place: place.code,
        number: other.number,
      });
  }
  return null;
}
