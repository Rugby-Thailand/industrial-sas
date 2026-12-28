/**
 * Inventory dashboard space map and insights, all by registered pallets (D8):
 *
 * - `history`: each zone's last 30 days (the map's Often-full view, often
 *   full, unused) and each building's 60-day trend (the forecast), from the
 *   monthly zone rollup: at most three months of one row per zone.
 * - `fit`: how much of the allowed stacking height pallets reach, and pallets
 *   kept in a zone of another storage condition, from the zones' occupancy
 *   entries (refused above `MAX_FIT_PLACEMENTS` held placements).
 * - `zone`: one zone's detail sheet: its 30 days, and the jobs in it: the
 *   sheets mapped to it (that zone's own index range, up to
 *   `MAX_ZONE_JOB_ROWS`) and the jobs of the pallets that stand there.
 *
 * Rules live in `convex/model/dashboard/spaceInsights.ts`. Only the building
 * filter applies.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { historyStartedAt } from "../lib/dailyHistory";
import { everHadPalletJob, type PalletJob } from "../lib/palletJobs";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { zoneOccupancyReady } from "../lib/zoneOccupancy";
import { CODE } from "../model/authorization/featureRegistry";
import {
  SPACE_INSIGHT_RULES,
  buildingSeries,
  forecast,
  heightUse,
  isOftenFull,
  isUnused,
  stackTops,
  storageConditionKey,
  windowStats,
  wrongStorageCondition,
  type StackedPlacement,
} from "../model/dashboard/spaceInsights";
import { businessDate, zoneLevel } from "../model/finishedGoods/dailyHistory";
import { recordedDays, windowStart } from "../model/finishedGoods/zoneMonths";
import { listedStock, stockByAge, zoneStockJobs } from "./jobReads";
import {
  customerNames,
  dashboardInput,
  liveArgs,
  refused,
  rowsUpTo,
  unappliedFilters,
} from "./shared";
import { historyFrom, historyMonths, zoneMonthRows } from "./zoneMonthReads";
import { zoneUse, type ZoneUse } from "./zoneReads";

/** Most held placements `fit` reads (about 2 MB of occupancy entries). */
const MAX_FIT_PLACEMENTS = 5_000;
/** Most distinct products `fit` checks for their storage condition. */
const MAX_FIT_PRODUCTS = 300;
/** Most sheets in stock one zone's detail reads (its own index range). */
const MAX_ZONE_JOB_ROWS = 1_000;
/** Most stored pallets it looks through for their jobs. */
const MAX_ZONE_PALLETS = 500;
/** Most jobs that can share one pallet, with room to spare. */
const JOBS_OF_PALLET = 20;
const ZONE_CUSTOMERS = 3;
const ZONE_OLDEST = 5;
const ZONE_FILTERS = ["buildingIds"] as const;

const historyStart = async (
  ctx: Parameters<typeof dashboardInput>[0],
  timezone: string,
) => {
  const startedAt = await historyStartedAt(ctx.tenantDb);
  return startedAt === null ? null : businessDate(timezone, startedAt);
};

/**
 * Floor used now over these zones, weighted by floor area (the same
 * weighting as `buildingSeries`); null when none is known.
 */
function liveLevel(zones: readonly ZoneUse[]) {
  let area = 0;
  let used = 0;
  for (const { zone, level } of zones) {
    if (level === null) continue;
    const size = zone.widthMm * zone.depthMm;
    area += size;
    used += (level.pct / 100) * size;
  }
  return area > 0 ? Math.round((used / area) * 1000) / 10 : null;
}

export const history = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, settings, timezone, filters } = input;
    const [use, historyStartedOn] = await Promise.all([
      zoneUse(ctx, warehouseId, filters.buildingIds),
      historyStart(ctx, timezone),
    ]);
    if (use === null) return refused("TOO_MANY_ROWS");
    const rules = SPACE_INSIGHT_RULES;
    const from = historyFrom(
      windowStart(today, rules.forecastWindowDays),
      historyStartedOn,
    );
    const windowFrom = windowStart(today, rules.windowDays);
    // At most three months of one row per zone: never over the read cap.
    const months = await zoneMonthRows(
      ctx.tenantDb,
      use.zones.map(({ zone }) => zone._id),
      historyMonths(from, today, historyStartedOn),
    );
    const fullPct = settings.zoneFullPct;
    const zones = use.zones.map((entry) => {
      const days = recordedDays(months?.get(entry.zone._id) ?? [], from, today);
      const stats = windowStats(
        days.filter((day) => day.date >= windowFrom),
        fullPct,
      );
      return { ...entry, days, stats };
    });
    const zoneRef = ({ zone }: ZoneUse) => ({
      id: zone._id,
      code: zone.code,
      buildingId: zone.buildingId,
      locationId: zone.locationId,
    });
    return {
      ok: true as const,
      zoneFullPct: fullPct,
      occupancyReady: use.ready,
      historyStartedOn,
      historyCapped: months === null,
      unappliedFilters: unappliedFilters(filters, ZONE_FILTERS),
      zones: zones.map(({ zone, stats }) => ({
        id: zone._id,
        fullDays: stats.fullDays,
        recordedDays: stats.recordedDays,
      })),
      oftenFull: zones
        .filter(({ stats }) => isOftenFull(stats))
        .sort(
          (a, b) =>
            b.stats.fullDays - a.stats.fullDays ||
            a.zone.code.localeCompare(b.zone.code),
        )
        .map((entry) => ({
          ...zoneRef(entry),
          fullDays: entry.stats.fullDays,
          recordedDays: entry.stats.recordedDays,
        })),
      unused: zones
        .filter(({ stats, level }) =>
          isUnused(stats, use.ready ? (level?.pct ?? null) : null),
        )
        .sort((a, b) => a.zone.code.localeCompare(b.zone.code))
        .map((entry) => ({
          ...zoneRef(entry),
          pct: entry.level!.pct,
          freeAreaSqMm: Math.round(
            entry.zone.widthMm *
              entry.zone.depthMm *
              (1 - entry.level!.pct / 100),
          ),
        })),
      buildings: use.buildings.map((building) => {
        // One set of zones for every point: those whose level is known now
        // (all of them while occupancy rebuilds, when today is left out).
        const own = zones.filter(
          ({ zone, level }) =>
            zone.buildingId === building._id && (!use.ready || level !== null),
        );
        // Recorded days before today, then today's level as it stands now.
        const points = buildingSeries(
          own.map(({ zone, days }) => ({
            areaSqMm: zone.widthMm * zone.depthMm,
            days: days.filter((day) => day.date < today),
          })),
        );
        const now = use.ready ? liveLevel(own) : null;
        if (now !== null) points.push({ date: today, pct: now });
        return {
          id: building._id,
          code: building.code,
          name: building.name,
          points,
          forecast: forecast(points, today, fullPct),
        };
      }),
    };
  },
});

/** A held placement in an occupancy entries row, when it has a measured height. */
function measured(placement: object): StackedPlacement | null {
  const row = placement as Partial<StackedPlacement> & { mode?: string };
  if (
    row.mode === "LOCATION_ONLY" ||
    typeof row.palletId !== "string" ||
    typeof row.zMm !== "number" ||
    typeof row.heightMm !== "number"
  )
    return null;
  return {
    palletId: row.palletId,
    supportPalletId: row.supportPalletId ?? null,
    zMm: row.zMm,
    heightMm: row.heightMm,
  };
}

export const fit = queryWithOrg({
  args: liveArgs,
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, filters } = input;
    const db = ctx.tenantDb;
    const use = await zoneUse(ctx, warehouseId, filters.buildingIds);
    if (use === null) return refused("TOO_MANY_ROWS");
    const base = {
      ok: true as const,
      occupancyReady: use.ready,
      unappliedFilters: unappliedFilters(filters, ZONE_FILTERS),
    };
    const held = use.zones.filter(({ level }) => (level?.held ?? 0) > 0);
    const placements = held.reduce((sum, { level }) => sum + level!.held, 0);
    if (!use.ready || placements > MAX_FIT_PLACEMENTS)
      return { ...base, capped: use.ready, height: [], wrongCondition: [] };
    const entries = await Promise.all(
      held.map(({ zone }) =>
        db
          .byIndex<Doc<"storageZoneOccupancyEntries">>(
            "storageZoneOccupancyEntries",
            "by_orgId_zoneId",
            [{ field: "zoneId", value: zone._id }],
          )
          .first(),
      ),
    );
    let capped = entries.some((row) => row !== null && !row.complete);
    const stacks = new Map<string, { topMm: number; allowedMm: number }[]>();
    const palletsByZone = new Map<string, Id<"finishedGoodsProducts">[]>();
    held.forEach(({ zone }, index) => {
      const row = entries[index];
      if (!row) return;
      const tops = stackTops(row.placements.flatMap((p) => measured(p) ?? []));
      const building = stacks.get(zone.buildingId) ?? [];
      for (const topMm of tops)
        building.push({ topMm, allowedMm: zone.maxStackHeightMm });
      stacks.set(zone.buildingId, building);
      palletsByZone.set(
        zone._id,
        row.pallets
          .filter((pallet) => pallet.retiredAt === undefined)
          .map((pallet) => pallet.productId),
      );
    });
    // Only zones that name a storage condition can hold a pallet wrongly.
    const conditioned = held.filter(
      ({ zone }) => storageConditionKey(zone.storageCondition) !== "ANY",
    );
    const productIds = [
      ...new Set(
        conditioned.flatMap(({ zone }) => palletsByZone.get(zone._id) ?? []),
      ),
    ];
    if (productIds.length > MAX_FIT_PRODUCTS) capped = true;
    const products = new Map(
      (
        await Promise.all(
          productIds
            .slice(0, MAX_FIT_PRODUCTS)
            .map((id) =>
              db.get<Doc<"finishedGoodsProducts">>("finishedGoodsProducts", id),
            ),
        )
      ).flatMap((row) => (row ? [[row._id as string, row]] : [])),
    );
    const wrongCondition = conditioned.flatMap(({ zone }) => {
      const wrong = (palletsByZone.get(zone._id) ?? []).flatMap((id) => {
        const product = products.get(id);
        return product &&
          wrongStorageCondition(product.storageCondition, zone.storageCondition)
          ? [storageConditionKey(product.storageCondition)]
          : [];
      });
      if (!wrong.length) return [];
      return [
        {
          id: zone._id,
          code: zone.code,
          buildingId: zone.buildingId,
          locationId: zone.locationId,
          pallets: wrong.length,
          zoneCondition: storageConditionKey(zone.storageCondition),
          productConditions: [...new Set(wrong)].sort(),
        },
      ];
    });
    return {
      ...base,
      capped,
      height: use.buildings.flatMap((building) => {
        const value = heightUse(stacks.get(building._id) ?? []);
        return value
          ? [
              {
                buildingId: building._id,
                code: building.code,
                name: building.name,
                ...value,
              },
            ]
          : [];
      }),
      wrongCondition,
    };
  },
});

/**
 * The jobs whose pallets stand in a zone, each once, or null when more pallets
 * stand there than one zone's detail reads. A warehouse without jobs on
 * pallets has none, for one read.
 */
async function palletJobsInZone(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  zoneId: Id<"storageZones">,
): Promise<PalletJob[] | null> {
  const db = ctx.tenantDb;
  if (!(await everHadPalletJob(db, warehouseId))) return [];
  const standing = await db
    .byIndex<Doc<"finishedGoodsPlacements">>(
      "finishedGoodsPlacements",
      "by_orgId_zoneId_status",
      [
        { field: "zoneId", value: zoneId },
        { field: "status", value: "STORED" },
      ],
    )
    .upTo(MAX_ZONE_PALLETS);
  if (standing.truncated) return null;
  const lines = await Promise.all(
    standing.rows.map(({ palletId }) =>
      db
        .byIndex<Doc<"stockPalletLines">>(
          "stockPalletLines",
          "by_orgId_palletId",
          [{ field: "palletId", value: palletId }],
        )
        .take(JOBS_OF_PALLET),
    ),
  );
  const ids = new Set(
    lines.flat().flatMap((line) => (line.pieces > 0 ? [line.jobId] : [])),
  );
  return Promise.all(
    [...ids].map((id) => db.getX<PalletJob>("stockPackJobs", id)),
  );
}

export const zone = queryWithOrg({
  args: { ...liveArgs, zoneId: v.string() },
  permissionCode: CODE.inventoryDashboard.read,
  target: { table: "storageZones" },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const input = await dashboardInput(ctx, args);
    if (!input.ok) return input;
    const { warehouseId, today, settings, timezone } = input;
    const db = ctx.tenantDb;
    // A link may name a deleted zone or one of another warehouse.
    const row = await db.get<Doc<"storageZones">>("storageZones", args.zoneId);
    if (!row || row.warehouseId !== warehouseId)
      return { ok: true as const, zone: null };
    const from = windowStart(today, SPACE_INSIGHT_RULES.windowDays);
    const [summary, ready, dayRows, jobs, palletJobs, historyStartedOn] =
      await Promise.all([
        db
          .byIndex<Doc<"storageZoneOccupancy">>(
            "storageZoneOccupancy",
            "by_orgId_zoneId",
            [{ field: "zoneId", value: row._id }],
          )
          .unique(),
        zoneOccupancyReady(db, warehouseId),
        db
          .byIndex<Doc<"storageZoneDailyOccupancy">>(
            "storageZoneDailyOccupancy",
            "by_orgId_zoneId_businessDate",
            [{ field: "zoneId", value: row._id }],
            {
              field: "businessDate",
              lower: { value: from, inclusive: true },
              upper: { value: today, inclusive: true },
            },
          )
          .all(SPACE_INSIGHT_RULES.windowDays),
        rowsUpTo(zoneStockJobs(db, row._id), MAX_ZONE_JOB_ROWS),
        palletJobsInZone(ctx, warehouseId, row._id),
        historyStart(ctx, timezone),
      ]);
    const level = !ready
      ? null
      : summary
        ? summary.complete
          ? zoneLevel(summary, row)
          : null
        : { pct: 0, held: 0 };
    const days = dayRows.map(({ businessDate: date, peakPct, lastPct }) => ({
      date,
      peakPct,
      lastPct,
    }));
    const stats = windowStats(days, settings.zoneFullPct);
    const here = stockByAge(
      (jobs ?? []).filter((scan) => scan.warehouseId === warehouseId),
      palletJobs ?? [],
      input,
    );
    const names = await customerNames(
      ctx,
      here.map((job) => job.row.customerId),
    );
    const byCustomer = new Map<string, { name: string | null; jobs: number }>();
    for (const job of here) {
      const { customerId } = job.row;
      // Who the ticket names, when the sheet is not linked to a customer.
      const written = job.kind === "SHEET" ? job.row.customer : undefined;
      const key = customerId ?? `text:${written ?? ""}`;
      const name = (customerId && names.get(customerId)) ?? written ?? null;
      const entry = byCustomer.get(key) ?? { name, jobs: 0 };
      entry.jobs += 1;
      byCustomer.set(key, entry);
    }
    const customers = [...byCustomer.values()].sort(
      (a, b) => b.jobs - a.jobs || (a.name ?? "").localeCompare(b.name ?? ""),
    );
    const old = here.filter(({ days }) => days >= settings.oldStockDays);
    return {
      ok: true as const,
      zoneFullPct: settings.zoneFullPct,
      oldStockDays: settings.oldStockDays,
      historyStartedOn,
      zone: {
        id: row._id,
        code: row.code,
        label: row.label,
        buildingId: row.buildingId,
        locationId: row.locationId,
        storageCondition: row.storageCondition ?? null,
        maxStackHeightMm: row.maxStackHeightMm,
        pct: level?.pct ?? null,
        held: level?.held ?? null,
      },
      days,
      fullDays: stats.fullDays,
      recordedDays: stats.recordedDays,
      jobs: {
        capped: jobs === null || palletJobs === null,
        count: here.length,
        oldStock: old.length,
        oldest: await listedStock(ctx, here.slice(0, ZONE_OLDEST), input),
        customers: customers.slice(0, ZONE_CUSTOMERS),
        otherCustomers: Math.max(0, customers.length - ZONE_CUSTOMERS),
      },
    };
  },
});
