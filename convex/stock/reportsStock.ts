/**
 * Everything that is in one building now, from the areas' derived rows, for
 * the reports, the exports and the list of places to count.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { PalletRow } from "../model/stock/assemble";
import { waitingPallets } from "./board";
import { palletRowOf, placeIdOf, zoneStockReader } from "./places";

/** Areas of one building that are read at once; the rest is cut off. */
const MAX_ZONES = 3_000;

export interface Building {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
}

export interface PalletInBuilding extends PalletRow {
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
      .upTo(MAX_ZONES),
    waitingPallets(ctx, warehouseId, buildingId),
  ]);
  const read = zoneStockReader(ctx, warehouseId);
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

/** People's names, each read once per answer. */
export function peopleReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<{ id: string; name: string }>>();
  return (id: Id<"users">) => {
    const person =
      known.get(id) ??
      ctx.members.displayName(id).then((name) => ({ id, name: name ?? "" }));
    known.set(id, person);
    return person;
  };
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
