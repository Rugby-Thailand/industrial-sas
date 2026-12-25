/**
 * Zone floor use for the inventory dashboard, from the derived occupancy
 * rows (`docs/operations/storage-zone-occupancy.md`): floor used by stored
 * and reserved registered pallets. Zones of active buildings only.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { zoneOccupancyReady } from "../lib/zoneOccupancy";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { zoneLevel, type ZoneLevel } from "../model/finishedGoods/dailyHistory";
import { rowsOfAll, rowsUpTo } from "./shared";

/** Most active zones (and buildings) one warehouse read covers. */
export const MAX_ZONES = 1_000;
/** With the archived ones: a new layout leaves the spots it replaced behind. */
const MAX_ZONE_ROWS = 3_000;
const MAX_BUILDINGS = 200;
const EMPTY = {
  complete: true,
  held: 0,
  storedFootprintAreaSqMm: 0,
  heldFootprintAreaSqMm: 0,
};

export interface ZoneUse {
  readonly zone: Doc<"storageZones">;
  /** Null when occupancy is being rebuilt or the zone has too many placements. */
  readonly level: ZoneLevel | null;
}

/** Active buildings' zones and their floor use, or null when there are too many. */
export async function zoneUse(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  buildingIds: readonly Id<"storageBuildings">[] | undefined,
) {
  const db = ctx.tenantDb;
  const warehouse = { field: "warehouseId", value: warehouseId };
  const [buildings, zones, summaries, ready] = await Promise.all([
    rowsUpTo(
      db.byIndex<Doc<"storageBuildings">>(
        "storageBuildings",
        "by_orgId_warehouseId_status_code",
        [warehouse, { field: "status", value: "ACTIVE" }],
      ),
      MAX_BUILDINGS,
    ),
    buildingIds?.length
      ? rowsOfAll(
          [...new Set(buildingIds)].map((buildingId) =>
            db.byIndex<Doc<"storageZones">>(
              "storageZones",
              "by_orgId_buildingId_code",
              [{ field: "buildingId", value: buildingId }],
            ),
          ),
          MAX_ZONE_ROWS,
        )
      : rowsUpTo(
          db.byIndex<Doc<"storageZones">>(
            "storageZones",
            "by_orgId_warehouseId_code",
            [warehouse],
          ),
          MAX_ZONE_ROWS,
        ),
    rowsUpTo(
      db.byIndex<Doc<"storageZoneOccupancy">>(
        "storageZoneOccupancy",
        "by_orgId_warehouseId",
        [warehouse],
      ),
      MAX_ZONE_ROWS,
    ),
    zoneOccupancyReady(db, warehouseId),
  ]);
  if (!buildings || !zones || !summaries) return null;
  const active = new Map(
    buildings
      .filter(
        (building) =>
          !buildingIds?.length || buildingIds.includes(building._id),
      )
      .map((building) => [building._id as string, building]),
  );
  const byZone = new Map(summaries.map((row) => [row.zoneId as string, row]));
  const use: ZoneUse[] = zones
    .filter(
      (zone) =>
        zone.status === "ACTIVE" &&
        zone.warehouseId === warehouseId &&
        active.has(zone.buildingId),
    )
    .map((zone) => {
      // Trusted rows cover every held placement, so a zone without one is empty.
      const summary = byZone.get(zone._id) ?? EMPTY;
      return {
        zone,
        level: ready && summary.complete ? zoneLevel(summary, zone) : null,
      };
    });
  if (use.length > MAX_ZONES) return null;
  return { ready, buildings: [...active.values()], zones: use };
}
