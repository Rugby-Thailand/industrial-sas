/**
 * Inventory dashboard space widget: each zone's geometry, the floor its
 * registered pallets use now, and how many days of the period it was full
 * (the monthly zone rollup, `./zoneMonthReads.ts`). Counts pallets, not
 * jobs, so only the building filter applies.
 */
import type { Doc } from "../_generated/dataModel";
import { historyStartedAt } from "../lib/dailyHistory";
import { queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { fullDays, recordedDays } from "../model/finishedGoods/zoneMonths";
import {
  dashboardPeriodInput,
  periodArgs,
  refused,
  rowsUpTo,
  unappliedFilters,
} from "./shared";
import { historyFrom, historyMonths, zoneMonthRows } from "./zoneMonthReads";
import { MAX_ZONES, zoneUse } from "./zoneReads";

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
    const historyStartedOn =
      startedAt === null ? null : businessDate(timezone, startedAt);
    // The months since history began: a building filter reads its zones'
    // rows, capped by zones × those months only.
    const months = await zoneMonthRows(
      db,
      warehouseId,
      historyMonths(period.from, period.to, historyStartedOn),
      filters.buildingIds?.length
        ? use.zones.map(({ zone }) => zone._id)
        : null,
    );
    const from = historyFrom(period.from, historyStartedOn);
    const history = new Map<string, { full: number; recorded: number }>();
    for (const [zoneId, rows] of months ?? []) {
      const days = recordedDays(rows, from, period.to);
      history.set(zoneId, {
        full: fullDays(days, settings.zoneFullPct),
        recorded: days.length,
      });
    }
    const buildingIds = new Set(use.buildings.map(({ _id }) => _id as string));
    return {
      ok: true as const,
      period: { from: period.from, to: period.to },
      zoneFullPct: settings.zoneFullPct,
      occupancyReady: use.ready,
      historyStartedOn,
      historyCapped: months === null,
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
        locationId: zone.locationId,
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
        daysFull: months === null ? null : (history.get(zone._id)?.full ?? 0),
        recordedDays:
          months === null ? null : (history.get(zone._id)?.recorded ?? 0),
      })),
    };
  },
});
