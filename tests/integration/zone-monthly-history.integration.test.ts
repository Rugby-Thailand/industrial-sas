import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { trackDailyHistory } from "../../convex/lib/dailyHistory";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import {
  ZONE_OCCUPANCY_VERSION,
  type ZoneOccupancySummary,
} from "../../convex/lib/zoneOccupancy";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  fullDays,
  recordedDays,
} from "../../convex/model/finishedGoods/zoneMonths";
import {
  createConvexTenantWorld,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
const BANGKOK = 420;
/** An instant on a Bangkok wall clock. */
const at = (date: string, hour: number, minute = 0) =>
  fromLocal(date, hour * 60 + minute, BANGKOK);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

/** One 1 m × 1 m zone and the occupancy changes the tracker would report for it. */
async function setup() {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/dailyHistorySweep.ts": () =>
      import("../../convex/finishedGoods/dailyHistorySweep"),
  });
  const orgId = world.orgA;
  const warehouseId = world.warehouses.alphaA;
  const stamps = {
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const zone = await world.t.run(async (ctx) => {
    const area = {
      grossAreaSqMm: 1e8,
      reservedAreaSqMm: 0,
      usableAreaSqMm: 1e8,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      orgId,
      warehouseId,
      code: "M",
      name: "Building M",
      widthMm: 10_000,
      depthMm: 10_000,
      defaultFloorHeightMm: 3_000,
      floorCount: 1,
      totalHeightMm: 3_000,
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
    const locationId = await ctx.db.insert("locations", {
      orgId,
      warehouseId,
      code: "M-Z1",
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      orgId,
      warehouseId,
      buildingId,
      floorId,
      locationId,
      code: "M-Z1",
      label: "M-Z1",
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 0,
      yMm: 0,
      widthMm: 1_000,
      depthMm: 1_000,
      maxStackHeightMm: 3_000,
      status: "ACTIVE",
      ...stamps,
    });
    return (await ctx.db.get(zoneId))!;
  });
  /** A summary of the zone at `pct` of its 1 m² floor. */
  const summary = (pct: number, held = 1) => ({
    warehouseId,
    buildingId: zone.buildingId,
    zoneId: zone._id,
    version: ZONE_OCCUPANCY_VERSION,
    complete: true,
    held,
    unmeasured: 0,
    buildingMismatch: false,
    storedFootprintAreaSqMm: pct * 10_000,
    heldFootprintAreaSqMm: 0,
  });
  const stored = (pct: number, held = 1) =>
    ({
      ...summary(pct, held),
      _id: "summary" as Id<"storageZoneOccupancy">,
      _creationTime: 0,
      orgId,
    }) as ZoneOccupancySummary;
  const access = (ctx: Ctx) =>
    createTenantDocumentAccess(
      { orgId, requestId: "zone-months" },
      createMutationTenantStorage(ctx, "zone-months"),
    );
  /** The zone's occupancy changed from `before` (null: never held) to `after`. */
  const change = (
    before: number | null,
    after: number,
    held = { before: 1, after: 1 },
  ) =>
    world.t.run((ctx) =>
      trackDailyHistory(access(ctx), "Asia/Bangkok").flush([
        {
          zone: zone as Doc<"storageZones">,
          before: before === null ? null : stored(before, held.before),
          after: summary(after, held.after),
        },
      ]),
    );
  const months = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("storageZoneMonthlyOccupancy").collect()).sort(
        (a, b) => a.month.localeCompare(b.month),
      ),
    );
  const days = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("storageZoneDailyOccupancy").collect())
        .map(({ businessDate, peakPct, lastPct }) => ({
          date: businessDate,
          peakPct,
          lastPct,
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    );
  /** Slots that hold a value, as `day-of-month → [peak, last]`. */
  const slots = (row: Doc<"storageZoneMonthlyOccupancy">) =>
    Object.fromEntries(
      row.peakPcts.flatMap((peak, index) =>
        peak === null ? [] : [[index + 1, [peak, row.lastPcts[index]]]],
      ),
    );
  const clear = () =>
    world.t.run(async (ctx) => {
      for (const table of [
        "storageZoneDailyOccupancy",
        "storageZoneMonthlyOccupancy",
      ] as const)
        for (const row of await ctx.db.query(table).collect())
          await ctx.db.delete(row._id);
    });
  return {
    world,
    warehouseId,
    zone,
    summary,
    change,
    months,
    days,
    slots,
    clear,
  };
}

describe("monthly zone rollup", () => {
  it("keeps a day exact through several changes, across the full line and back", async () => {
    const { change, months, days, slots } = await setup();
    vi.setSystemTime(at("2026-12-10", 9));
    await change(null, 50);
    vi.setSystemTime(at("2026-12-10", 10));
    await change(50, 97);
    vi.setSystemTime(at("2026-12-10", 15));
    await change(97, 60);
    const [month, ...others] = await months();
    expect(others).toEqual([]);
    expect(month).toMatchObject({ month: "2026-12" });
    expect(month!.peakPcts).toHaveLength(31);
    // The day's peak stays 97, its last level is 60: as the daily row says.
    expect(slots(month!)).toEqual({ 10: [97, 60] });
    expect(await days()).toEqual([
      { date: "2026-12-10", peakPct: 97, lastPct: 60 },
    ]);
    // Counted once at the default 95%, and not at all under a 98% setting.
    const recorded = recordedDays([month!], "2026-12-01", "2026-12-31");
    expect(fullDays(recorded, 95)).toBe(1);
    expect(fullDays(recorded, 98)).toBe(0);
  });

  it("carries an unchanged day into its month once", async () => {
    const { world, warehouseId, summary, change, months, slots } =
      await setup();
    vi.setSystemTime(at("2026-12-10", 9));
    await change(null, 60);
    await world.t.run((ctx) =>
      ctx.db.insert("storageZoneOccupancy", {
        orgId: world.orgA,
        ...summary(60),
      }),
    );
    vi.setSystemTime(at("2026-12-12", 0, 5));
    const carry = () =>
      world.t.mutation(internal.finishedGoods.dailyHistorySweep.carryForward, {
        warehouseId,
        businessDate: "2026-12-11",
      });
    expect(await carry()).toEqual({ written: 1, isDone: true });
    expect(await carry()).toEqual({ written: 0, isDone: true });
    const [month] = await months();
    expect(slots(month!)).toEqual({ 10: [60, 60], 11: [60, 60] });
  });

  it("dates months by Bangkok time across the year boundary", async () => {
    const { change, months, slots } = await setup();
    vi.setSystemTime(at("2026-12-31", 23, 59));
    await change(null, 40);
    // 00:01 on 1 January in Bangkok is still 31 December in UTC.
    vi.setSystemTime(at("2027-01-01", 0, 1));
    expect(new Date(Date.now()).toISOString()).toMatch(/^2026-12-31T17:01/);
    await change(40, 80);
    const [december, january] = await months();
    expect(december).toMatchObject({ month: "2026-12" });
    expect(slots(december!)).toEqual({ 31: [40, 40] });
    expect(january).toMatchObject({ month: "2027-01" });
    expect(slots(january!)).toEqual({ 1: [80, 80] });
  });

  it("writes the day before a first change into the previous month", async () => {
    const { change, months, slots, clear } = await setup();
    // History starts on 30 November; the zone then sits at 30% unchanged.
    vi.setSystemTime(at("2026-11-30", 10));
    await change(null, 30);
    await clear();
    vi.setSystemTime(at("2026-12-01", 0, 1));
    await change(30, 70);
    const [november, december] = await months();
    expect(slots(november!)).toEqual({ 30: [30, 30] });
    expect(slots(december!)).toEqual({ 1: [70, 70] });
  });

  it("never fills a day before history began", async () => {
    const { world, warehouseId, change, months, slots } = await setup();
    // The first history write ever: the zone already held 30%.
    vi.setSystemTime(at("2026-12-10", 9));
    await change(30, 45);
    const [month] = await months();
    expect(slots(month!)).toEqual({ 10: [45, 45] });
    expect(
      await world.t.mutation(
        internal.finishedGoods.dailyHistorySweep.carryForward,
        { warehouseId, businessDate: "2026-12-09" },
      ),
    ).toEqual({ written: 0, isDone: true });
    expect(slots((await months())[0]!)).toEqual({ 10: [45, 45] });
  });

  it("catches a month up with a day written before the rollup", async () => {
    const { world, change, months, days, slots } = await setup();
    vi.setSystemTime(at("2026-12-10", 9));
    await change(null, 50);
    // As if today's row predates the rollup: the month row is missing.
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("storageZoneMonthlyOccupancy")
        .collect())
        await ctx.db.delete(row._id);
    });
    // A change that leaves the day's numbers as they were.
    vi.setSystemTime(at("2026-12-10", 11));
    await change(50, 50);
    expect(await days()).toEqual([
      { date: "2026-12-10", peakPct: 50, lastPct: 50 },
    ]);
    expect(slots((await months())[0]!)).toEqual({ 10: [50, 50] });
  });

  it("fills a changed day's month slot in the nightly sweep (the deploy day)", async () => {
    const { world, warehouseId, summary, change, months, days, slots } =
      await setup();
    vi.setSystemTime(at("2026-12-10", 9));
    await change(null, 70);
    await world.t.run(async (ctx) => {
      await ctx.db.insert("storageZoneOccupancy", {
        orgId: world.orgA,
        ...summary(70),
      });
      // As if the zone changed before this deploy: a day row, no month row.
      for (const row of await ctx.db
        .query("storageZoneMonthlyOccupancy")
        .collect())
        await ctx.db.delete(row._id);
    });
    vi.setSystemTime(at("2026-12-11", 0, 5));
    expect(
      await world.t.mutation(
        internal.finishedGoods.dailyHistorySweep.carryForward,
        { warehouseId, businessDate: "2026-12-10" },
      ),
    ).toEqual({ written: 0, isDone: true });
    // The day row stays as it was; its month slot is filled from it.
    expect(await days()).toEqual([
      { date: "2026-12-10", peakPct: 70, lastPct: 70 },
    ]);
    expect(slots((await months())[0]!)).toEqual({ 10: [70, 70] });
  });
});
