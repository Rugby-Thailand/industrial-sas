/**
 * Everything that is in one building now, from the areas' derived rows, for
 * the reports and the set-up check.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { PalletRow } from "../model/stock/assemble";
import { waitingInTotals } from "./board";
import { palletRowOf, placeIdOf, zoneStockReader } from "./places";
import { MAX_AREAS } from "./shared";

export interface Building {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
}

interface PalletInBuilding extends PalletRow {
  /** Where it stands. Without one it waits, maybe for a place kept for it. */
  readonly placeId?: Id<"locations">;
}

export interface BuildingStock {
  readonly pallets: readonly PalletInBuilding[];
  /** Places in use, with stock or without. */
  readonly places: ReadonlySet<Id<"locations">>;
  /** The building has more than one answer can hold. */
  readonly more: boolean;
}

export async function buildingStock(
  ctx: TenantFunctionContext,
  { warehouseId, buildingId }: Building,
): Promise<BuildingStock> {
  const [zones, { waiting, truncated }] = await Promise.all([
    ctx.tenantDb
      .byIndex<Doc<"storageZones">>(
        "storageZones",
        "by_orgId_buildingId_code",
        [{ field: "buildingId", value: buildingId }],
      )
      .upTo(MAX_AREAS),
    waitingInTotals(ctx, warehouseId, buildingId),
  ]);
  // Nobody asks these numbers which pallets are on their way.
  const read = zoneStockReader(ctx, warehouseId, { moves: false });
  const pallets: PalletInBuilding[] = waiting.map((row) => palletRowOf(row));
  const places = new Set<Id<"locations">>();
  await Promise.all(
    zones.rows.map(async (zone) => {
      const { holds, pallets: known } = await read(zone._id);
      const simple = (zone.mode ?? "SIMPLE") === "SIMPLE";
      if (zone.status === "ACTIVE") places.add(zone.locationId);
      for (const hold of holds) {
        const pallet = known.get(hold.palletId);
        if (!pallet) continue;
        if (!hold.stored) {
          // The new place of a pallet that still stands elsewhere is no stock.
          if (pallet.holdId === hold.id) pallets.push(pallet);
          continue;
        }
        const placeId = simple
          ? zone.locationId
          : await placeIdOf(ctx, {
              locationId: zone.locationId,
              ...(hold.positionId
                ? {
                    supportPositionId:
                      hold.positionId as Id<"storagePositions">,
                  }
                : {}),
            });
        if (zone.status === "ACTIVE") places.add(placeId);
        pallets.push({ ...pallet, placeId });
      }
    }),
  );
  return { pallets, places, more: zones.truncated || truncated };
}

/** A place's printed code, each read once per answer. */
export function placeCodeReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<string>>();
  return (id: Id<"locations">) => {
    const code =
      known.get(id) ??
      ctx.tenantDb
        .get<Doc<"locations">>("locations", id)
        .then((row) => row?.code ?? "");
    known.set(id, code);
    return code;
  };
}
