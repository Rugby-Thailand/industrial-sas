import { describe, expect, it } from "vitest";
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
import { steadyZoneDay } from "../../convex/model/finishedGoods/dailyHistory";
import {
  daysInMonth,
  withDays,
} from "../../convex/model/finishedGoods/zoneMonths";
import { addDays, fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { measured } from "../fixtures/query-read-stats";

type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
const identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const MODULES = Object.fromEntries(
  ["space", "spaceInsights", "settings"].map((name) => [
    `../convex/dashboard/${name}.ts`,
    () => import(`../../convex/dashboard/${name}.ts`),
  ]),
);
const TODAY = "2026-12-10";
const ZONES_PER_BUILDING = 400;
/** Zone 2 m × 2 m: one percent of its floor in mm². */
const PCT_AREA = 40_000;

function value(outcome: unknown) {
  const result = outcome as { ok: boolean; value?: unknown };
  expect(result.ok, JSON.stringify(outcome)).toBe(true);
  return result.value as Record<string, unknown>;
}

async function base(world: ConvexTenantWorld) {
  const orgId = world.orgA;
  const warehouseId = world.warehouses.alphaA;
  const stamps = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const area = {
    grossAreaSqMm: 1e10,
    reservedAreaSqMm: 0,
    usableAreaSqMm: 1e10,
  };
  const building = async (ctx: Ctx, code: string) => {
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code,
      name: `Building ${code}`,
      widthMm: 100_000,
      depthMm: 100_000,
      defaultFloorHeightMm: 6_000,
      floorCount: 1,
      totalHeightMm: 6_000,
      ...area,
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      orgId,
      warehouseId,
      buildingId,
      floorNumber: 1,
      ...area,
      version: 1,
      updatedAt: 1,
      updatedByUserId: world.userA,
    });
    return { buildingId, floorId };
  };
  const zone = async (
    ctx: Ctx,
    at: { buildingId: Id<"storageBuildings">; floorId: Id<"storageFloors"> },
    code: string,
    extra: { storageCondition?: string; maxStackHeightMm?: number } = {},
  ) => {
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      ...at,
      locationId,
      code,
      label: code,
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 0,
      yMm: 0,
      widthMm: 2_000,
      depthMm: 2_000,
      maxStackHeightMm: extra.maxStackHeightMm ?? 3_500,
      ...(extra.storageCondition
        ? { storageCondition: extra.storageCondition }
        : {}),
      status: "ACTIVE",
      ...stamps,
    });
    return { zoneId, locationId };
  };
  const occupancy = (
    ctx: Ctx,
    zoneId: Id<"storageZones">,
    buildingId: Id<"storageBuildings">,
    pct: number,
    held = 1,
  ) =>
    ctx.db.insert("storageZoneOccupancy", {
      orgId,
      warehouseId,
      buildingId,
      zoneId,
      version: ZONE_OCCUPANCY_VERSION,
      complete: true,
      held,
      unmeasured: 0,
      buildingMismatch: false,
      storedFootprintAreaSqMm: pct * PCT_AREA,
      heldFootprintAreaSqMm: 0,
    });
  const ready = (ctx: Ctx) =>
    ctx.db.insert("storageZoneOccupancyReadiness", {
      orgId,
      warehouseId,
      version: ZONE_OCCUPANCY_VERSION,
      ready: true,
    });
  /** A zone's month row with each day's level from `pct(date)` (null: no row). */
  const month = (
    ctx: Ctx,
    zoneId: Id<"storageZones">,
    buildingId: Id<"storageBuildings">,
    key: string,
    pct: (date: string) => number | null,
  ) => {
    const days = Array.from({ length: daysInMonth(key) }, (_, index) => {
      const date = `${key}-${String(index + 1).padStart(2, "0")}`;
      const level = date > TODAY ? null : pct(date);
      return level === null
        ? []
        : [{ date, day: steadyZoneDay({ pct: level, held: 1 }) }];
    }).flat();
    const slots = withDays(key, null, days);
    return ctx.db.insert("storageZoneMonthlyOccupancy", {
      orgId,
      warehouseId,
      buildingId,
      zoneId,
      month: key,
      peakPcts: [...slots.peakPcts],
      lastPcts: [...slots.lastPcts],
    });
  };
  const historyFrom = (ctx: Ctx, date: string) =>
    ctx.db.insert("finishedGoodsHistoryStarts", {
      orgId,
      startedAt: fromLocal(date, 600, 420),
    });
  return {
    orgId,
    warehouseId,
    stamps,
    building,
    zone,
    occupancy,
    ready,
    month,
    historyFrom,
  };
}

/**
 * 800 zones in two buildings, history since 1 November. Zone A-000 is full
 * on the 1st–12th of November and every December day; B zones sit at 10%.
 * Building A's zones fill 0.5% a day from 40% on 1 November.
 */
async function bigWarehouse() {
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const seed = await base(world);
  const ids = await world.t.run(async (ctx) => {
    const a = await seed.building(ctx, "A");
    const b = await seed.building(ctx, "B");
    await seed.ready(ctx);
    await seed.historyFrom(ctx, "2026-11-01");
    const zones: Record<string, Id<"storageZones">> = {};
    for (const [at, code] of [
      [a, "A"],
      [b, "B"],
    ] as const)
      for (let n = 0; n < ZONES_PER_BUILDING; n++) {
        const name = `${code}-${String(n).padStart(3, "0")}`;
        const { zoneId } = await seed.zone(ctx, at, name);
        zones[name] = zoneId;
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
        await seed.occupancy(ctx, zoneId, at.buildingId, level(TODAY));
        for (const key of ["2026-11", "2026-12"])
          await seed.month(ctx, zoneId, at.buildingId, key, level);
      }
    return { a, b, zones };
  });
  return { world, ...seed, ...ids, actor: world.t.withIdentity(identity) };
}

describe("space zones at 800 zones", () => {
  it("reads one month row per zone per month, never the zone-days", async () => {
    const { world, warehouseId, zones } = await bigWarehouse();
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
  });

  it("caps a building filter by the months since history began, not the period's days", async () => {
    const { world, warehouseId, a, zones } = await bigWarehouse();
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
  });

  it("reads a whole year of 800 zones, one range per active zone", async () => {
    const { world, warehouseId, zones } = await bigWarehouse();
    // History since January: 800 zones × 12 months fits the cap.
    await world.t.run(async (ctx) => {
      const start = await ctx.db.query("finishedGoodsHistoryStarts").first();
      await ctx.db.patch(start!._id, {
        startedAt: fromLocal("2026-01-01", 600, 420),
      });
      // An inactive zone keeps its rows, but no read covers it.
      await ctx.db.patch(zones["A-001"]!, { status: "INACTIVE" });
    });
    expect(800 * 12).toBeLessThanOrEqual(MAX_ZONE_MONTH_ROWS);
    const { value: result, stats } = await measured<Record<string, unknown>>(
      world,
      space.zones,
      {
        warehouseId,
        today: TODAY,
        period: { mode: "custom", from: "2025-12-10", to: TODAY },
      },
    );
    expect(result).toMatchObject({ ok: true, historyCapped: false });
    const rows = result["zones"] as { id: string; daysFull: number }[];
    expect(rows).toHaveLength(799);
    expect(rows.some(({ id }) => id === zones["A-001"])).toBe(false);
    // Only November and December rows exist, and none of the inactive zone.
    expect(stats.ranges["storageZoneMonthlyOccupancy"]).toBe(799);
    expect(stats.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(1_598);
    expect(rows.find(({ id }) => id === zones["A-000"])).toMatchObject({
      daysFull: 22,
    });
    // A full month row stays under 1 KB, so the cap stays under 13 MB.
    const perRow = stats.bytes["storageZoneMonthlyOccupancy"]! / 1_598;
    expect(perRow).toBeLessThan(1_024);
  });

  it("refuses zones × months over the cap before reading", async () => {
    const { world, zones } = await bigWarehouse();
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

  it("counts full days against the warehouse's current threshold", async () => {
    const { actor, warehouseId, zones } = await bigWarehouse();
    const args = {
      warehouseId,
      today: TODAY,
      period: { mode: "month", year: 2026, month: 11 } as const,
    };
    const daysFull = async () =>
      (
        value(await actor.query(api.dashboard.space.zones, args))["zones"] as {
          id: string;
          daysFull: number;
        }[]
      ).find(({ id }) => id === zones["A-000"])!.daysFull;
    expect(await daysFull()).toBe(12);
    // Lowered to 80%: every stored November day of A-000 now counts.
    expect(
      value(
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

describe("space insights from history", () => {
  it("finds often-full and unused zones and forecasts a filling building", async () => {
    const { world, warehouseId, a, zones } = await bigWarehouse();
    const { value: result, stats } = await measured<Record<string, unknown>>(
      world,
      spaceInsights.history,
      { warehouseId, today: TODAY },
    );
    expect(result).toMatchObject({ ok: true, historyCapped: false });
    // Two months of rows (history began 1 November), one per zone each.
    expect(stats.rangeDocs["storageZoneMonthlyOccupancy"]).toBe(1_600);
    expect(result["oftenFull"]).toEqual([
      expect.objectContaining({
        id: zones["A-000"],
        code: "A-000",
        // 11 November – 10 December: the 11th, the 12th and 10 December days.
        fullDays: 12,
        recordedDays: 30,
      }),
    ]);
    // Every B zone sat at 10% for the whole month.
    const unused = result["unused"] as { code: string; pct: number }[];
    expect(unused).toHaveLength(ZONES_PER_BUILDING);
    expect(
      unused.every(({ code, pct }) => code.startsWith("B-") && pct === 10),
    ).toBe(true);
    const buildings = result["buildings"] as {
      id: string;
      points: unknown[];
      forecast: Parameters<typeof showsForecast>[0];
    }[];
    const filling = buildings.find(({ id }) => id === a.buildingId)!;
    expect(filling.points).toHaveLength(40);
    expect(filling.forecast).toMatchObject({ kind: "filling" });
    expect(showsForecast(filling.forecast)).toBe(true);
    const zoneRows = result["zones"] as { id: string; fullDays: number }[];
    expect(zoneRows).toHaveLength(800);
    expect(zoneRows.find(({ id }) => id === zones["A-000"])!.fullDays).toBe(12);
  });

  it("forecasts over the same zones every day when only some have history", async () => {
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const seed = await base(world);
    /** 50% on 1 November, one point more each day. */
    const level = (date: string) =>
      50 +
      (Date.parse(`${date}T00:00:00Z`) - Date.UTC(2026, 10, 1)) / 86_400_000;
    const buildingId = await world.t.run(async (ctx) => {
      const at = await seed.building(ctx, "P");
      await seed.ready(ctx);
      await seed.historyFrom(ctx, "2026-11-01");
      // P-1 holds pallets; P-2 – P-5 never held one (no rows at all).
      const { zoneId } = await seed.zone(ctx, at, "P-1");
      await seed.occupancy(ctx, zoneId, at.buildingId, level(TODAY));
      for (const key of ["2026-11", "2026-12"])
        await seed.month(ctx, zoneId, at.buildingId, key, level);
      for (const code of ["P-2", "P-3", "P-4", "P-5"])
        await seed.zone(ctx, at, code);
      return at.buildingId;
    });
    const result = value(
      await world.t
        .withIdentity(identity)
        .query(api.dashboard.spaceInsights.history, {
          warehouseId: seed.warehouseId,
          today: TODAY,
        }),
    );
    const [building] = result["buildings"] as {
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

  it("hides the forecast until 21 days of history", async () => {
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const seed = await base(world);
    const buildingId = await world.t.run(async (ctx) => {
      const at = await seed.building(ctx, "N");
      await seed.ready(ctx);
      await seed.historyFrom(ctx, addDays(TODAY, -19));
      const { zoneId } = await seed.zone(ctx, at, "N-1");
      await seed.occupancy(ctx, zoneId, at.buildingId, 60);
      await seed.month(ctx, zoneId, at.buildingId, "2026-11", () => 30);
      await seed.month(ctx, zoneId, at.buildingId, "2026-12", (date) =>
        date >= addDays(TODAY, -19) ? 40 : null,
      );
      return at.buildingId;
    });
    const result = value(
      await world.t
        .withIdentity(identity)
        .query(api.dashboard.spaceInsights.history, {
          warehouseId: seed.warehouseId,
          today: TODAY,
        }),
    );
    // November rows lie before history began: only 20 days count.
    expect(result["buildings"]).toEqual([
      expect.objectContaining({
        id: buildingId,
        forecast: { kind: "collecting", days: 20 },
      }),
    ]);
  });
});

describe("space fit and zone detail", () => {
  async function smallWarehouse() {
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
    const seed = await base(world);
    const { orgId, warehouseId, stamps } = seed;
    const ids = await world.t.run(async (ctx) => {
      const at = await seed.building(ctx, "F");
      await seed.ready(ctx);
      await seed.historyFrom(ctx, "2026-11-01");
      const dry = await seed.zone(ctx, at, "F-DRY", {
        storageCondition: "DRY",
      });
      const open = await seed.zone(ctx, at, "F-OPEN");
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
        zone: { zoneId: Id<"storageZones">; locationId: Id<"locations"> },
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
          ctx,
          zone.zoneId,
          at.buildingId,
          pallets.length * 25,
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
      await seed.month(ctx, dry.zoneId, at.buildingId, "2026-12", (date) =>
        date >= "2026-12-05" ? 96 : 50,
      );
      for (const date of ["2026-12-09", "2026-12-10"])
        await ctx.db.insert("storageZoneDailyOccupancy", {
          orgId,
          warehouseId,
          buildingId: at.buildingId,
          zoneId: dry.zoneId,
          businessDate: date,
          peakPct: 96,
          lastPct: 75,
          peakHeldCount: 3,
          lastHeldCount: 3,
        });
      const customer = await ctx.db.insert("customers", {
        orgId,
        code: "ALPHA",
        name: "Alpha Buyer",
        normalizedName: "alpha buyer",
        status: "ACTIVE",
        version: 1,
        ...stamps,
      });
      const job = (n: number, scannedOn: string, extra: object = {}) =>
        ctx.db.insert("finishedGoodsJobScans", {
          orgId,
          warehouseId,
          factoryOrder: `FO-${n}`,
          productBarcodeText: `B-${n}`,
          locationText: "F-DRY",
          mapped: true,
          zoneId: dry.zoneId,
          locationId: dry.locationId,
          source: "MANUAL",
          version: 1,
          ...stamps,
          createdAt: fromLocal(scannedOn, 600, 420),
          ...extra,
        });
      await job(1, "2026-06-01", { customerId: customer });
      await job(2, "2026-12-01", { customerId: customer });
      await job(3, "2026-12-02", { customer: "Walk-in" });
      await job(4, "2026-12-03", { zoneId: open.zoneId });
      await job(5, "2026-12-04", { shippedAt: 1 });
      return { at, dry, open, customer };
    });
    return { world, ...seed, ...ids, actor: world.t.withIdentity(identity) };
  }

  it("measures stacking height and finds pallets kept in the wrong condition", async () => {
    const { actor, warehouseId, at, dry } = await smallWarehouse();
    const result = value(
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
      value(
        await actor.query(api.dashboard.spaceInsights.zone, {
          warehouseId,
          today: TODAY,
          zoneId: "not-a-zone",
        }),
      ),
    ).toEqual({ ok: true, zone: null });
  });
});
