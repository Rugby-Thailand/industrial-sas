/**
 * Inventory dashboard space widget: each zone's geometry, the floor its
 * registered pallets use now, and how many days of the period it was full
 * (`storageZoneDailyOccupancy`). Counts pallets, not jobs, so only the
 * building filter applies.
 */
import type { Doc } from "../_generated/dataModel";
import { historyStartedAt } from "../lib/dailyHistory";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import {
  dashboardPeriodInput,
  periodArgs,
  refused,
  rowsUpTo,
  unappliedFilters,
} from "./shared";
import { MAX_ZONES, zoneUse } from "./zoneReads";

/**
 * Most zone-day rows one read sums; a longer history reports `historyCapped`.
 * The sweep writes a row per zone per day, so a warehouse of 800 zones
 * reaches it after 12 days; a building filter reads only its own zones.
 */
const MAX_ZONE_DAY_ROWS = 10_000;
const ZONE_DAYS = "storageZoneDailyOccupancy";
type ZoneDay = Doc<typeof ZONE_DAYS>;

export const zones = queryWithOrg({
  args: periodArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardPeriodInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, period, settings, timezone, filters } = input;
    const db = ctx.tenantDb;
    const warehouse = { field: "warehouseId", value: warehouseId };
    const dates = {
      field: "businessDate",
      lower: { value: period.from, inclusive: true },
      upper: { value: period.to, inclusive: true },
    };
    const [use, floors, startedAt] = await Promise.all([
      zoneUse(ctx, warehouseId, filters.buildingIds),
      rowsUpTo(
        db.byIndex<Doc<"storageFloors">>(
          "storageFloors",
          "by_orgId_warehouseId_buildingId_floorNumber",
          [warehouse],
        ),
        MAX_ZONES,
      ),
      historyStartedAt(db),
    ]);
    if (use === null || floors === null) return refused("TOO_MANY_ROWS");
    /** The period's zone-day rows, or null when there are too many to sum. */
    const zoneDays = async (): Promise<readonly ZoneDay[] | null> => {
      if (!filters.buildingIds?.length)
        return rowsUpTo(
          db.byIndex<ZoneDay>(
            ZONE_DAYS,
            "by_orgId_warehouseId_businessDate",
            [warehouse],
            dates,
          ),
          MAX_ZONE_DAY_ROWS,
        );
      // At most one row per zone per day.
      if (use.zones.length * period.days > MAX_ZONE_DAY_ROWS) return null;
      const parts = await Promise.all(
        use.zones.map(({ zone }) =>
          rowsUpTo(
            db.byIndex<ZoneDay>(
              ZONE_DAYS,
              "by_orgId_zoneId_businessDate",
              [{ field: "zoneId", value: zone._id }],
              dates,
            ),
            period.days,
          ),
        ),
      );
      return parts.some((part) => part === null)
        ? null
        : parts.flatMap((part) => part!);
    };
    const days = await zoneDays();
    const history = new Map<string, { full: number; recorded: number }>();
    for (const day of days ?? []) {
      const zone = history.get(day.zoneId) ?? { full: 0, recorded: 0 };
      zone.recorded += 1;
      if (day.peakPct >= settings.zoneFullPct) zone.full += 1;
      history.set(day.zoneId, zone);
    }
    const buildingIds = new Set(use.buildings.map(({ _id }) => _id as string));
    return {
      ok: true as const,
      period: { from: period.from, to: period.to },
      zoneFullPct: settings.zoneFullPct,
      occupancyReady: use.ready,
      historyStartedOn:
        startedAt === null ? null : businessDate(timezone, startedAt),
      historyCapped: days === null,
      unappliedFilters: unappliedFilters(filters, ["buildingIds"]),
      hasPlacements: use.zones.some(({ level }) => (level?.held ?? 0) > 0),
      buildings: use.buildings.map((building) => ({
        id: building._id,
        code: building.code,
        name: building.name,
        widthMm: building.widthMm,
        depthMm: building.depthMm,
        floorCount: building.floorCount,
      })),
      floors: floors
        .filter((floor) => buildingIds.has(floor.buildingId))
        .map((floor) => ({
          id: floor._id,
          buildingId: floor.buildingId,
          floorNumber: floor.floorNumber,
          widthMm: floor.widthMm ?? null,
          depthMm: floor.depthMm ?? null,
          offsetXMm: floor.offsetXMm ?? 0,
          offsetYMm: floor.offsetYMm ?? 0,
        })),
      zones: use.zones.map(({ zone, level }) => ({
        id: zone._id,
        buildingId: zone.buildingId,
        floorId: zone.floorId,
        code: zone.code,
        label: zone.label,
        xMm: zone.xMm,
        yMm: zone.yMm,
        widthMm: zone.widthMm,
        depthMm: zone.depthMm,
        storageCondition: zone.storageCondition ?? null,
        pct: level?.pct ?? null,
        held: level?.held ?? null,
        full: level !== null && level.pct >= settings.zoneFullPct,
        daysFull: days === null ? null : (history.get(zone._id)?.full ?? 0),
        recordedDays:
          days === null ? null : (history.get(zone._id)?.recorded ?? 0),
      })),
    };
  },
});
