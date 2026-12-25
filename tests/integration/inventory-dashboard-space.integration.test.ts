import { beforeAll, describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as space from "../../convex/dashboard/space";
import * as spaceInsights from "../../convex/dashboard/spaceInsights";
import {
  MAX_ZONE_MONTH_ROWS,
  zoneMonthRows,
} from "../../convex/dashboard/zoneMonthReads";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../convex/model/dashboard/settings";
import { showsForecast } from "../../convex/model/dashboard/spaceInsights";
import { measured } from "../fixtures/query-read-stats";

import {
  dashboardRows,
  dashboardWorld,
  TODAY,
  warehouseWithZones,
} from "../fixtures/dashboard-world";
import { expectAllowed } from "../fixtures/domain-results";

const buildingSize = {
  widthMm: 100_000,
  depthMm: 100_000,
  defaultFloorHeightMm: 6_000,
};
const ZONES_PER_BUILDING = 400;
/** Zone 2 m × 2 m: one percent of its floor in mm². */
const PCT_AREA = 40_000;
/**
 * 800 zones in two buildings, history since 1 November. Zone A-000 is full
 * on the 1st–12th of November and every December day; B zones sit at 10%.
 * Building A's zones fill 0.5% a day from 40% on 1 November.
 */
async function bigWarehouse() {
  const base = await dashboardWorld();
  const { world } = base;
  const ids = await world.t.run(async (ctx) => {
    const seed = dashboardRows(ctx, world);
    const a = await seed.building("A", buildingSize);
    const b = await seed.building("B", buildingSize);
    await seed.ready();
    await seed.historyFrom("2026-11-01");
    // Archived zones retain their history. No read should cover these rows.
    const inactive = await seed.zone(a, "A-OFF", { status: "INACTIVE" });
    for (const key of ["2026-11", "2026-12"])
      await seed.month(inactive, key, () => 100);
    // Together with the active ones that is more than one read may answer for.
    for (let n = 0; n < 250; n++)
      await seed.zone(b, `B-OLD-${n}`, { status: "INACTIVE" });
    const zones: Record<string, Id<"storageZones">> = {};
    for (const [at, code] of [
      [a, "A"],
      [b, "B"],
    ] as const)
      for (let n = 0; n < ZONES_PER_BUILDING; n++) {
        const name = `${code}-${String(n).padStart(3, "0")}`;

        const zone = await seed.zone(at, name, { maxStackHeightMm: 3500 });
        zones[name] = zone.zoneId;
        const trend = (date: string) =>
          40 +
          ((Number(new Date(`${date}T00:00:00Z`)) - Date.UTC(2026, 10, 1)) /
            86_400_000) *
            0.5;
        const level =
          name === "A-000"
            ? (date: string) =>
                date.startsWith("2026-12") || date <= "2026-11-12" ? 97 : 80
            : code === "A"
              ? trend
              : () => 10;

        await seed.occupancy(zone, level(TODAY) * PCT_AREA);
        for (const key of ["2026-11", "2026-12"])
          await seed.month(zone, key, level);
      }
    return { a, zones, inactive: inactive.zoneId };
  });
  return { ...base, ...ids };
}

describe("space reads at 800 active zones", () => {
  let warehouse: Awaited<ReturnType<typeof bigWarehouse>>;
  beforeAll(async () => {
    warehouse = await bigWarehouse();
  });

  it("reads by month for a cycle, a filtered building and warehouse insights", async () => {
    const { world, warehouseId, a, zones } = warehouse;
    const { value: result, stats } = await measured<Record<string, unknown>>(
      world,
      space.zones,
      {
        warehouseId,
        today: TODAY,
        period: { mode: "cycle", year: 2026, month: 12 },
      },
    );
    expect(result).toMatchObject({ ok: true, historyCapped: false });
    const rows = result["zones"] as {
      id: string;
      daysFull: number;
      recordedDays: number;
    }[];
    expect(rows).toHaveLength(800);
    // 26 November – 10 December: A-000 full on the 10 December days.
    expect(rows.find(({ id }) => id === zones["A-000"])).toMatchObject({
      daysFull: 10,
      recordedDays: 15,
    });
    expect(stats.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(1_600);
    expect(stats.rangeDocs["storageZoneDailyOccupancy"]).toBeUndefined();
    const bytes = Object.values(stats.bytes).reduce((sum, n) => sum + n, 0);
    expect(bytes).toBeLessThan(4 * 1024 * 1024);
    const year = { mode: "custom", from: "2026-01-01", to: TODAY } as const;
    // 400 zones × 344 days would be far over any read cap; 400 × 2 months is not.
    const filtered = await measured<Record<string, unknown>>(
      world,
      space.zones,
      {
        warehouseId,
        today: TODAY,
        period: year,
        filters: { buildingIds: [a.buildingId] },
      },
    );
    expect(filtered.value).toMatchObject({ historyCapped: false });
    expect(filtered.stats.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(800);
    expect(
      (filtered.value["zones"] as { id: string; daysFull: number }[]).find(
        ({ id }) => id === zones["A-000"],
      ),
    ).toMatchObject({ daysFull: 22 });

    // The insights query also uses the rollup for all 800 zones.
    const { value: insights, stats: insightReads } = await measured<
      Record<string, unknown>
    >(world, spaceInsights.history, { warehouseId, today: TODAY });
    expect(insights).toMatchObject({ ok: true, historyCapped: false });
    // Two months of rows (history began 1 November), one per zone each.
    expect(insightReads.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(1_600);
    expect(insights["oftenFull"]).toEqual([
      expect.objectContaining({
        id: zones["A-000"],
        code: "A-000",
        // 11 November – 10 December: the 11th, the 12th and 10 December days.
        fullDays: 12,
        recordedDays: 30,
      }),
    ]);
    // Every B zone sat at 10% for the whole month.
    const unused = insights["unused"] as { code: string; pct: number }[];
    expect(unused).toHaveLength(ZONES_PER_BUILDING);
    expect(
      unused.every(({ code, pct }) => code.startsWith("B-") && pct === 10),
    ).toBe(true);
    const buildings = insights["buildings"] as {
      id: string;
      points: unknown[];
      forecast: Parameters<typeof showsForecast>[0];
    }[];
    const filling = buildings.find(({ id }) => id === a.buildingId)!;
    expect(filling.points).toHaveLength(40);
    expect(filling.forecast).toMatchObject({ kind: "filling" });
    // Within the display horizon, so the card shows.
    expect(showsForecast(filling.forecast)).toBe(true);
    const zoneRows = insights["zones"] as { id: string; fullDays: number }[];
    expect(zoneRows).toHaveLength(800);
    expect(zoneRows.find(({ id }) => id === zones["A-000"])!.fullDays).toBe(12);
  });

  it("reads a year in one range per active zone and refuses over-budget reads", async () => {
    const { world, warehouseId, zones, inactive } = warehouse;
    // A full year from history start. Only November and December have rows.
    expect(800 * 12).toBeLessThanOrEqual(MAX_ZONE_MONTH_ROWS);
    const { value: result, stats } = await measured<Record<string, unknown>>(
      world,
      space.zones,
      {
        warehouseId,
        today: "2027-10-31",
        period: { mode: "custom", from: "2026-11-01", to: "2027-10-31" },
      },
    );
    expect(result).toMatchObject({ ok: true, historyCapped: false });
    const rows = result["zones"] as { id: string; daysFull: number }[];
    expect(rows).toHaveLength(800);
    expect(rows.some(({ id }) => id === inactive)).toBe(false);
    // Only November and December rows exist, and none of the inactive zone.
    expect(stats.ranges["storageZoneMonthlyOccupancy"]).toBe(800);
    expect(stats.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(1_600);
    expect(rows.find(({ id }) => id === zones["A-000"])).toMatchObject({
      daysFull: 22,
    });
    // A full month row stays under 1 KB, so the cap stays under 13 MB.
    const perRow = stats.bytes["storageZoneMonthlyOccupancy"]! / 1_600;
    expect(perRow).toBeLessThan(1_024);

    // Three zones × two months: the smaller budget must be refused.
    const ids = [zones["A-000"]!, zones["A-001"]!, zones["B-000"]!];
    const read = (limit: number) =>
      world.t.run(async (ctx) => {
        const db = createTenantDocumentAccess(
          { orgId: world.orgA, requestId: "zone-month-cap" },
          createMutationTenantStorage(ctx, "zone-month-cap"),
        );
        const rows = await zoneMonthRows(
          db,
          ids,
          ["2026-11", "2026-12"],
          limit,
        );
        return rows === null ? null : [...rows.values()].flat().length;
      });
    expect(await read(5)).toBeNull();
    expect(await read(6)).toBe(6);
  });
});

async function seedWorld() {
  const base = await warehouseWithZones();
  const { world, buildingX, z1, z2 } = base;
  await world.t.run(async (ctx) => {
    const { day, month } = dashboardRows(ctx, world);
    const first = { buildingId: buildingX, zoneId: z1 };
    const second = { buildingId: buildingX, zoneId: z2 };
    const levels: Record<string, number> = {
      "2026-11-20": 99,
      "2026-12-01": 96,
      "2026-12-02": 90,
      "2026-12-05": 99,
    };
    for (const [date, pct] of Object.entries(levels))
      await day(first, date, pct);
    for (const key of ["2026-11", "2026-12"])
      await month(first, key, (date) => levels[date] ?? null);
    await day(second, "2026-12-03", 30);
    await month(second, "2026-12", (date) =>
      date === "2026-12-03" ? 30 : null,
    );
  });
  return base;
}

describe("inventory dashboard space", () => {
  const december = { mode: "cycle", year: 2026, month: 12 } as const;

  it("returns active zones with floor use and days full in the period", async () => {
    const { actor, live, z1, z2, z4, buildingX } = await seedWorld();
    const space = expectAllowed(
      await actor.query(api.dashboard.space.zones, {
        ...live(),
        period: december,
      }),
    );
    expect(space).toMatchObject({
      ok: true,
      period: { from: "2026-11-26", to: TODAY },
      zoneFullPct: 95,
      occupancyReady: true,
      historyStartedOn: "2026-11-25",
      historyCapped: false,
      hasPlacements: true,
    });
    const zones = space["zones"] as { id: string }[];
    expect(zones.map(({ id }) => id).sort()).toEqual([z1, z2, z4].sort());
    expect(zones.find(({ id }) => id === z1)).toMatchObject({
      code: "X-Z1",
      buildingId: buildingX,
      pct: 97.5,
      held: 4,
      full: true,
      daysFull: 2,
      recordedDays: 3,
    });
    expect(zones.find(({ id }) => id === z2)).toMatchObject({
      pct: 25,
      full: false,
      daysFull: 0,
      recordedDays: 1,
    });
    // An active zone without an occupancy row is empty.
    expect(zones.find(({ id }) => id === z4)).toMatchObject({
      pct: 0,
      held: 0,
      daysFull: 0,
    });
    expect((space["floors"] as unknown[]).length).toBe(2);
  });

  it("filters by building, reports filters it cannot apply and hides floor use while occupancy rebuilds", async () => {
    const { world, actor, live, alpha, buildingX, z1, z2 } = await seedWorld();
    const filtered = expectAllowed(
      await actor.query(api.dashboard.space.zones, {
        ...live({ buildingIds: [buildingX], customerIds: [alpha] }),
        period: december,
      }),
    );
    expect(
      (filtered["zones"] as { id: string }[]).map(({ id }) => id).sort(),
    ).toEqual([z1, z2].sort());
    expect(filtered["unappliedFilters"]).toEqual(["customerIds"]);
    // A building filter reads each of its zones' history.
    expect(filtered).toMatchObject({ historyCapped: false });
    expect(filtered["zones"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: z1, daysFull: 2, recordedDays: 3 }),
        expect.objectContaining({ id: z2, daysFull: 0, recordedDays: 1 }),
      ]),
    );

    await world.t.run(async (ctx) => {
      const row = await ctx.db.query("storageZoneOccupancyReadiness").first();
      await ctx.db.patch(row!._id, { ready: false });
    });
    const rebuilding = expectAllowed(
      await actor.query(api.dashboard.space.zones, {
        ...live(),
        period: december,
      }),
    );
    expect(rebuilding).toMatchObject({ occupancyReady: false });
    expect(
      (rebuilding["zones"] as { pct: number | null }[]).every(
        ({ pct }) => pct === null,
      ),
    ).toBe(true);
    expect(
      expectAllowed(await actor.query(api.dashboard.alerts.summary, live())),
    ).toMatchObject({ fullZones: { count: 0, occupancyReady: false } });
  });

  it("counts full days against the warehouse's current threshold", async () => {
    const { world, actor, warehouseId } = await dashboardWorld();
    const zoneId = await world.t.run(async (ctx) => {
      const seed = dashboardRows(ctx, world);
      const zone = await seed.zone(await seed.building("A"), "A-000");
      await seed.ready();
      await seed.historyFrom("2026-11-01");
      await seed.month(zone, "2026-11", (date) =>
        date <= "2026-11-12" ? 97 : 80,
      );
      return zone.zoneId;
    });
    const args = {
      warehouseId,
      today: TODAY,
      period: { mode: "month", year: 2026, month: 11 } as const,
    };
    const daysFull = async () =>
      (
        expectAllowed(await actor.query(api.dashboard.space.zones, args))[
          "zones"
        ] as {
          id: string;
          daysFull: number;
        }[]
      ).find(({ id }) => id === zoneId)!.daysFull;
    expect(await daysFull()).toBe(12);
    // Lowered to 80%: every stored November day of A-000 now counts.
    expect(
      expectAllowed(
        await actor.mutation(api.dashboard.settings.save, {
          warehouseId,
          expectedVersion: 0,
          settings: { ...DEFAULT_DASHBOARD_SETTINGS, zoneFullPct: 80 },
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await daysFull()).toBe(30);
  });
});

it("uses live and historical levels over the same floor area, from history start", async () => {
  const { world, actor, live } = await dashboardWorld();
  const buildingId = await world.t.run(async (ctx) => {
    const seed = dashboardRows(ctx, world);
    const floor = await seed.building("P");
    await seed.ready();
    await seed.historyFrom("2026-11-21");
    const zone = await seed.zone(floor, "P-1");
    await seed.zone(floor, "P-2"); // Empty for the whole period, no rows.
    await seed.occupancy(zone, 60 * PCT_AREA);
    for (const key of ["2026-11", "2026-12"])
      await seed.month(zone, key, () => 40);
    return floor.buildingId;
  });
  const history = expectAllowed(
    await actor.query(api.dashboard.spaceInsights.history, live()),
  );
  expect(history.buildings).toMatchObject([
    {
      id: buildingId,
      forecast: { kind: "collecting", days: 20 },
      points: expect.arrayContaining([
        { date: "2026-11-21", pct: 20 },
        { date: TODAY, pct: 30 },
      ]),
    },
  ]);
});

it("forecasts over the same zones every day when only some have history", async () => {
  const { world, actor, live } = await dashboardWorld();
  /** 50% on 1 November, one point more each day. */
  const level = (date: string) =>
    50 + (Date.parse(`${date}T00:00:00Z`) - Date.UTC(2026, 10, 1)) / 86_400_000;
  const buildingId = await world.t.run(async (ctx) => {
    const seed = dashboardRows(ctx, world);
    const floor = await seed.building("P");
    await seed.ready();
    await seed.historyFrom("2026-11-01");
    // P-1 holds pallets; P-2 – P-5 never held one (no rows at all).
    const zone = await seed.zone(floor, "P-1");
    await seed.occupancy(zone, level(TODAY) * PCT_AREA);
    for (const key of ["2026-11", "2026-12"])
      await seed.month(zone, key, level);
    for (const code of ["P-2", "P-3", "P-4", "P-5"])
      await seed.zone(floor, code);
    return floor.buildingId;
  });
  const [building] = expectAllowed(
    await actor.query(api.dashboard.spaceInsights.history, live()),
  ).buildings as {
    id: string;
    points: { date: string; pct: number }[];
    forecast: Record<string, unknown>;
  }[];
  expect(building!.id).toBe(buildingId);
  // Each day, P-1's level over five zones' floor: today (live) included.
  expect(building!.points).toHaveLength(40);
  for (const point of building!.points)
    expect(point.pct).toBeCloseTo(level(point.date) / 5, 5);
  expect(building!.points.at(-1)).toEqual({ date: TODAY, pct: 17.8 });
  expect(building!.forecast).toMatchObject({
    kind: "filling",
    perWeekPct: 1.4,
    trendPct: 17.8,
  });
});

describe("space fit and zone detail", () => {
  async function smallWarehouse() {
    const base = await dashboardWorld();
    const { world, warehouseId } = base;
    const orgId = world.orgA;
    const ids = await world.t.run(async (ctx) => {
      const seed = dashboardRows(ctx, world);
      const { stamps } = seed;
      const at = await seed.building("F", buildingSize);
      await seed.ready();
      await seed.historyFrom("2026-11-01");
      const dry = await seed.zone(at, "F-DRY", {
        storageCondition: "DRY",
        maxStackHeightMm: 3500,
      });
      const open = await seed.zone(at, "F-OPEN", { maxStackHeightMm: 3500 });
      const product = (sku: string, storageCondition: string) =>
        ctx.db.insert("finishedGoodsProducts", {
          orgId,
          warehouseId,
          sku,
          name: sku,
          unit: "pcs",
          storageFormat: "PALLET",
          storageCondition,
          status: "ACTIVE",
          ...stamps,
        });
      const cool = await product("COLD-1", "COOL");
      const dryGoods = await product("DRY-1", "DRY");
      /** Held pallets in a zone, as its occupancy entries row lists them. */
      const holds = async (
        zone: typeof dry,
        pallets: { productId: Id<"finishedGoodsProducts">; onTopOf?: number }[],
      ) => {
        const entries = [];
        const facts = [];
        const palletIds: Id<"finishedGoodsPallets">[] = [];
        for (const [index, pallet] of pallets.entries()) {
          const palletId = await ctx.db.insert("finishedGoodsPallets", {
            orgId,
            warehouseId,
            productId: pallet.productId,
            code: `P-${zone.zoneId.slice(-4)}-${index}`,
            quantity: 1,
            status: "STORED",
            ...stamps,
          });
          palletIds.push(palletId);
          const below =
            pallet.onTopOf === undefined
              ? undefined
              : palletIds[pallet.onTopOf];
          const placement = {
            warehouseId,
            palletId,
            buildingId: at.buildingId,
            floorId: at.floorId,
            zoneId: zone.zoneId,
            locationId: zone.locationId,
            positionCode: "F",
            qrValue: "Q",
            status: "STORED" as const,
            xMm: 0,
            yMm: 0,
            zMm: below === undefined ? 0 : 1_100,
            widthMm: 1_000,
            depthMm: 1_000,
            heightMm: 1_100,
            rotation: 0 as const,
            ...(below === undefined ? {} : { supportPalletId: below }),
            ...stamps,
          };
          const placementId = await ctx.db.insert("finishedGoodsPlacements", {
            orgId,
            ...placement,
          });
          const row = (await ctx.db.get(placementId))!;
          entries.push({
            _id: row._id,
            _creationTime: row._creationTime,
            palletId,
            status: "STORED" as const,
            positionCode: "F",
            updatedAt: 1,
            xMm: 0,
            yMm: 0,
            zMm: placement.zMm,
            widthMm: 1_000,
            depthMm: 1_000,
            heightMm: 1_100,
            rotation: 0 as const,
            ...(below === undefined ? {} : { supportPalletId: below }),
          });
          facts.push({
            _id: palletId,
            productId: pallet.productId,
            code: `P-${index}`,
            quantity: 1,
            status: "STORED" as const,
          });
        }
        await ctx.db.insert("storageZoneOccupancyEntries", {
          orgId,
          warehouseId,
          buildingId: at.buildingId,
          zoneId: zone.zoneId,
          version: ZONE_OCCUPANCY_VERSION,
          complete: true,
          placements: entries,
          pallets: facts,
        });

        await seed.occupancy(
          zone,
          pallets.length * 25 * PCT_AREA,
          pallets.length,
        );
      };
      // F-DRY: two cold-storage pallets and a dry one, one stacked on another.
      await holds(dry, [
        { productId: cool },
        { productId: cool, onTopOf: 0 },
        { productId: dryGoods },
      ]);
      // F-OPEN names no condition: nothing there is in the wrong place.
      await holds(open, [
        { productId: cool },
        { productId: cool },
        { productId: dryGoods },
        { productId: dryGoods },
      ]);
      await seed.month(dry, "2026-12", (date) =>
        date >= "2026-12-05" ? 96 : 50,
      );
      for (const date of ["2026-12-09", "2026-12-10"])
        await seed.day(dry, date, 96, {
          lastPct: 75,
          peakHeldCount: 3,
          lastHeldCount: 3,
        });
      const customer = await seed.customer("ALPHA", "Alpha Buyer");
      const job = (n: number, scannedOn: string, extra: object = {}) =>
        seed.scan(`FO-${n}`, scannedOn, {
          productBarcodeText: `B-${n}`,
          locationText: "F-DRY",
          mapped: true,
          zoneId: dry.zoneId,
          locationId: dry.locationId,
          ...extra,
        });
      await job(1, "2026-06-01", { customerId: customer });
      await job(2, "2026-12-01", { customerId: customer });
      await job(3, "2026-12-02", { customer: "Walk-in" });
      await job(4, "2026-12-03", { zoneId: open.zoneId });
      await job(5, "2026-12-04", { shippedAt: 1 });
      return { at, dry, open, customer };
    });

    return { ...base, ...ids };
  }

  it("measures stacking height and finds pallets kept in the wrong condition", async () => {
    const { actor, warehouseId, at, dry } = await smallWarehouse();
    const result = expectAllowed(
      await actor.query(api.dashboard.spaceInsights.fit, {
        warehouseId,
        today: TODAY,
      }),
    );
    expect(result).toMatchObject({ ok: true, capped: false });
    // Stacks: 2.2 m (two pallets) and five of 1.1 m, in 3.5 m zones.
    expect(result["height"]).toEqual([
      expect.objectContaining({
        buildingId: at.buildingId,
        stacks: 6,
        usedPct: 37,
        averageAllowedMm: 3_500,
      }),
    ]);
    expect(result["wrongCondition"]).toEqual([
      {
        id: dry.zoneId,
        code: "F-DRY",
        buildingId: at.buildingId,
        locationId: dry.locationId,
        pallets: 2,
        zoneCondition: "DRY",
        productConditions: ["COOL"],
      },
    ]);
  });

  it("describes one zone: its 30 days and the jobs mapped to it", async () => {
    const { world, actor, warehouseId, dry } = await smallWarehouse();
    const { value: result, stats } = await measured<Record<string, unknown>>(
      world,
      spaceInsights.zone,
      { warehouseId, today: TODAY, zoneId: dry.zoneId },
    );
    // Only this zone's jobs in stock: not the other zone's, not shipped ones.
    expect(stats.rangeDocs["finishedGoodsJobScans"]).toBe(3);
    expect(result).toMatchObject({
      ok: true,
      zone: { id: dry.zoneId, code: "F-DRY", pct: 75, held: 3 },
      days: [
        { date: "2026-12-09", peakPct: 96, lastPct: 75 },
        { date: "2026-12-10", peakPct: 96, lastPct: 75 },
      ],
      fullDays: 2,
      recordedDays: 2,
    });
    expect(result["jobs"]).toMatchObject({
      capped: false,
      count: 3,
      oldStock: 1,
      customers: [
        { name: "Alpha Buyer", jobs: 2 },
        { name: "Walk-in", jobs: 1 },
      ],
      otherCustomers: 0,
    });
    const oldest = (result["jobs"] as { oldest: { factoryOrder: string }[] })
      .oldest;
    expect(oldest.map(({ factoryOrder }) => factoryOrder)).toEqual([
      "FO-1",
      "FO-2",
      "FO-3",
    ]);
    // A zone of another warehouse, or no zone at all, is not found.
    expect(
      expectAllowed(
        await actor.query(api.dashboard.spaceInsights.zone, {
          warehouseId,
          today: TODAY,
          zoneId: "not-a-zone",
        }),
      ),
    ).toEqual({ ok: true, zone: null });
  });
});
