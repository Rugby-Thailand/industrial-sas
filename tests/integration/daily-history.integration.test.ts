import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as packing from "../../convex/stock/packing";
import type * as DailyStock from "../../convex/lib/dailyStock";
import { trackFinishedGoodsWrites } from "../../convex/lib/finishedGoodsSummary";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../../convex/lib/tenantDb";
import { createMutationTenantStorage } from "../../convex/lib/tenantStorage";
import {
  fullDays,
  recordedDays,
} from "../../convex/model/finishedGoods/zoneMonths";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

import { call, expectAllowed, expectWritten } from "../fixtures/domain-results";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  dashboardRows,
  jobScan,
  occupancySummary,
} from "../fixtures/dashboard-world";
import { storePallets } from "../fixtures/stored-pallets";
import { trackDailyHistory } from "../../convex/lib/dailyHistory";
import type { ZoneOccupancySummary } from "../../convex/lib/zoneOccupancy";

/** A stock page small enough to page through in a test; 0 keeps the real one. */
const stockPage = vi.hoisted(() => ({ size: 0 }));
vi.mock("../../convex/lib/dailyStock", async (importOriginal) => {
  const actual = await importOriginal<typeof DailyStock>();
  return {
    ...actual,
    get STOCK_PAGE_SIZE() {
      return stockPage.size || actual.STOCK_PAGE_SIZE;
    },
  };
});

type ScanId = Id<"finishedGoodsJobScans">;
type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
const BANGKOK = 420;
/** An instant on a Bangkok wall clock. */
const at = (date: string, hour: number, minute = 0) =>
  fromLocal(date, hour * 60 + minute, BANGKOK);

async function setupWorld() {
  const world = await createConvexTenantWorld({
    "../convex/finishedGoods/searchIndexBackfill.ts": () =>
      import("../../convex/finishedGoods/searchIndexBackfill"),
    "../convex/finishedGoods/dailyHistorySweep.ts": () =>
      import("../../convex/finishedGoods/dailyHistorySweep"),
  });
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const warehouseId = world.warehouses.alphaA;

  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("HISTORY", "History Buyer"),
  );
  const scan = (n: number, createdAt: number, extra: object = {}) =>
    jobScan(world, `FO-HIST-${n}`, createdAt, {
      version: 1,
      productBarcodeText: `HIST-${n}`,
      ...extra,
    });
  const access = (ctx: Ctx) =>
    createTenantDocumentAccess(
      { orgId: world.orgA, requestId: "daily-history" },
      createMutationTenantStorage(ctx, "daily-history"),
    );
  /** Writes through the finished-goods tracker, as `inventoryWriter` does. */
  const tracked = <T>(write: (db: TenantDocumentAccess) => Promise<T>) =>
    world.t.run(async (ctx) => {
      const writes = trackFinishedGoodsWrites(access(ctx), "Asia/Bangkok");
      const result = await write(writes.db);
      await writes.flush();
      return result;
    });
  /**
   * One warehouse's daily stats as `date|customer` → non-zero counts
   * (`ALL`: every customer).
   */
  const stats = (warehouse: Id<"warehouses"> = warehouseId) =>
    world.t.run(async (ctx) =>
      Object.fromEntries(
        (await ctx.db.query("finishedGoodsDailyStats").collect())
          .filter((row) => row.warehouseId === warehouse)
          .map((row) => [
            `${row.businessDate}|${row.customerId === customerId ? "C" : (row.customerId ?? "ALL")}`,
            Object.fromEntries(
              Object.entries(row).filter(
                ([key, value]) =>
                  typeof value === "number" &&
                  value !== 0 &&
                  !key.startsWith("_"),
              ),
            ),
          ]),
      ),
    );
  const zoneDays = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("storageZoneDailyOccupancy").collect())
        .map(
          ({
            businessDate,
            peakPct,
            lastPct,
            peakHeldCount,
            lastHeldCount,
          }) => ({
            businessDate,
            peakPct,
            lastPct,
            peakHeldCount,
            lastHeldCount,
          }),
        )
        .sort((a, b) => a.businessDate.localeCompare(b.businessDate)),
    );
  /** Forget the zone rows, as for a zone that has not changed since the start. */
  const clearZoneDays = () =>
    world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("storageZoneDailyOccupancy")
        .collect())
        await ctx.db.delete(row._id);
    });
  return {
    access,
    world,
    warehouseId,
    customerId,
    scan,
    tracked,
    stats,
    zoneDays,
    clearZoneDays,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at("2026-12-10", 9));
});
afterEach(() => vi.useRealTimers());

describe("daily stats in the finished-goods tracker", () => {
  it("counts jobs in, shipments, returns and deletes on their Bangkok dates", async () => {
    const { customerId, scan, tracked, stats } = await setupWorld();
    const [linked, unlinked] = await tracked(async (db) => [
      (await db.insert(
        "finishedGoodsJobScans",
        scan(1, Date.now(), { customerId, deliveryOn: "2026-12-12" }),
      )) as ScanId,
      (await db.insert("finishedGoodsJobScans", scan(2, Date.now()))) as ScanId,
    ]);
    expect(await stats()).toEqual({
      "2026-12-10|ALL": { jobsIn: 2 },
      "2026-12-10|C": { jobsIn: 1 },
    });

    // Shipped a day after its delivery date, three days after the scan.
    vi.setSystemTime(at("2026-12-13", 10));
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", linked!, { shippedAt: Date.now() }),
    );
    const shipped = {
      jobsShipped: 1,
      shippedLate: 1,
      daysLateSum: 1,
      daysInStockSum: 3,
    };
    expect(await stats()).toMatchObject({
      "2026-12-13|ALL": shipped,
      "2026-12-13|C": shipped,
    });

    // Return to stock reverses the shipment on its ship date, removing the
    // rows it leaves empty.
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", linked!, { shippedAt: undefined }),
    );
    // Deleting an unshipped scan takes it out of jobs in on its scan date.
    await tracked((db) => db.delete("finishedGoodsJobScans", unlinked!));
    expect(await stats()).toEqual({
      "2026-12-10|ALL": { jobsIn: 1 },
      "2026-12-10|C": { jobsIn: 1 },
    });
  });

  it("counts only events from the history start, on the same day too", async () => {
    const { world, customerId, scan, tracked, stats } = await setupWorld();
    // Before the first history write: a scan at 08:00 and a shipment at 08:30
    // of a job scanned two days earlier. Neither was counted.
    const [early, shipped] = await world.t.run(async (ctx) => [
      await ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...scan(1, at("2026-12-10", 8)),
      }),
      await ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...scan(2, at("2026-12-08", 9), {
          customerId,
          shippedAt: at("2026-12-10", 8, 30),
        }),
      }),
    ]);
    // 09:00: the first history write starts counting.
    await tracked((db) =>
      db.insert("finishedGoodsJobScans", scan(3, Date.now())),
    );
    expect(
      await world.t.run((ctx) =>
        ctx.db.query("finishedGoodsHistoryStarts").collect(),
      ),
    ).toEqual([expect.objectContaining({ startedAt: at("2026-12-10", 9) })]);
    expect(await stats()).toEqual({ "2026-12-10|ALL": { jobsIn: 1 } });

    // Deleting the 08:00 scan and returning the 08:30 shipment reverse
    // nothing: neither was counted, though both are dated today.
    vi.setSystemTime(at("2026-12-10", 10));
    await tracked(async (db) => {
      await db.delete("finishedGoodsJobScans", early!);
      await db.patch("finishedGoodsJobScans", shipped!, {
        shippedAt: undefined,
      });
    });
    expect(await stats()).toEqual({ "2026-12-10|ALL": { jobsIn: 1 } });

    // Shipped again after the start, it counts, and its return reverses it.
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", shipped!, { shippedAt: Date.now() }),
    );
    const again = { jobsShipped: 1, daysInStockSum: 2 };
    expect(await stats()).toEqual({
      "2026-12-10|ALL": { jobsIn: 1, ...again },
      "2026-12-10|C": again,
    });
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", shipped!, { shippedAt: undefined }),
    );
    expect(await stats()).toEqual({ "2026-12-10|ALL": { jobsIn: 1 } });
  });

  it("moves a counted job to another warehouse, and never an uncounted one", async () => {
    const { world, warehouseId, customerId, scan, tracked, stats } =
      await setupWorld();
    const other = world.warehouses.bravoA;
    const uncounted = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...scan(1, at("2026-12-10", 8), { warehouseId: other }),
      }),
    );
    const [moved] = await tracked(async (db) => [
      (await db.insert(
        "finishedGoodsJobScans",
        scan(2, Date.now(), { customerId }),
      )) as ScanId,
      await db.insert("finishedGoodsJobScans", scan(3, Date.now())),
    ]);
    // The other warehouse has no row that day: the move creates it.
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", moved!, { warehouseId: other }),
    );
    expect(await stats()).toEqual({ "2026-12-10|ALL": { jobsIn: 1 } });
    expect(await stats(other)).toEqual({
      "2026-12-10|ALL": { jobsIn: 1 },
      "2026-12-10|C": { jobsIn: 1 },
    });
    // A scan from before the start joins a warehouse with a row that day
    // without being counted there, and leaves its own without a change.
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", uncounted, { warehouseId }),
    );
    expect(await stats()).toEqual({ "2026-12-10|ALL": { jobsIn: 1 } });
    expect(await stats(other)).toEqual({
      "2026-12-10|ALL": { jobsIn: 1 },
      "2026-12-10|C": { jobsIn: 1 },
    });
  });

  it("never changes a day from before history began", async () => {
    const { world, customerId, scan, tracked, stats } = await setupWorld();
    const [deleted, relinked] = await world.t.run(async (ctx) =>
      Promise.all(
        [1, 2].map((n) =>
          ctx.db.insert("finishedGoodsJobScans", {
            orgId: world.orgA,
            ...scan(n, at("2026-11-01", 9)),
          }),
        ),
      ),
    );
    await tracked(async (db) => {
      await db.delete("finishedGoodsJobScans", deleted!);
      await db.patch("finishedGoodsJobScans", relinked!, { customerId });
    });
    expect(await stats()).toEqual({});
    // Shipping an older job counts today, with its full time in stock.
    await tracked((db) =>
      db.patch("finishedGoodsJobScans", relinked!, { shippedAt: Date.now() }),
    );
    expect(await stats()).toEqual({
      "2026-12-10|ALL": { jobsShipped: 1, daysInStockSum: 39 },
      "2026-12-10|C": { jobsShipped: 1, daysInStockSum: 39 },
    });
  });

  it("dates writes at 23:59 and 00:01 Bangkok on different days", async () => {
    const { scan, tracked, stats } = await setupWorld();
    vi.setSystemTime(at("2026-12-10", 23, 59));
    await tracked((db) =>
      db.insert("finishedGoodsJobScans", scan(1, Date.now())),
    );
    vi.setSystemTime(at("2026-12-11", 0, 1));
    await tracked((db) =>
      db.insert("finishedGoodsJobScans", scan(2, Date.now())),
    );
    expect(await stats()).toEqual({
      "2026-12-10|ALL": { jobsIn: 1 },
      "2026-12-11|ALL": { jobsIn: 1 },
    });
  });
});

describe("daily stats through the commands", () => {
  it("ships and returns a job and keeps the day's row in step", async () => {
    const { world, warehouseId, customerId, scan, stats } = await setupWorld();
    const id = await world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsJobScans", {
        orgId: world.orgA,
        ...scan(1, at("2026-12-08", 9), {
          customerId,
          customerLinkSource: "MANUAL",
          deliveryOn: "2026-12-10",
        }),
      }),
    );
    const selection = async (requestId: string) => ({
      warehouseId,
      requestId,
      ids: [id],
      expectedVersions: [
        { id, version: (await world.t.run((ctx) => ctx.db.get(id)))!.version! },
      ],
    });
    expectWritten(
      await call(world, jobShipments.shipJobScans, await selection("ship")),
    );
    const onTime = { jobsShipped: 1, shippedOnTime: 1, daysInStockSum: 2 };
    expect(await stats()).toEqual({
      "2026-12-10|ALL": onTime,
      "2026-12-10|C": onTime,
    });

    vi.setSystemTime(at("2026-12-10", 15));
    expectWritten(
      await call(
        world,
        jobShipments.returnJobScansToStock,
        await selection("return"),
      ),
    );
    expect(await stats()).toEqual({});

    // A scan saved today, then deleted, leaves the day as it was.
    const saved = expectWritten(
      await call(world, jobScans.saveJobScans, {
        warehouseId,
        requestId: "save",
        locationText: "DOCK",
        items: [
          {
            factoryOrder: "FO-HIST-9",
            productBarcodeText: "HIST-9",
            source: "MANUAL",
          },
        ],
      }),
    ) as ScanId;
    expect((await stats())["2026-12-10|ALL"]).toEqual({ jobsIn: 1 });
    expectWritten(
      await call(world, jobScans.deleteJobScans, {
        warehouseId,
        requestId: "delete",
        ids: [saved],
        expectedVersions: [{ id: saved, version: 1 }],
      }),
    );
    expect(await stats()).toEqual({});
  });
});

describe("pallets and zones", () => {
  it("counts pallets that came and left and keeps the zone's peak", async () => {
    const setup = await setupWorld();
    const { stats, zoneDays } = setup;
    const stored = await storePallets(setup.world);
    expect((await stats())["2026-12-10|ALL"]).toEqual({ palletsIn: 3 });
    expect(await zoneDays()).toEqual([
      {
        businessDate: "2026-12-10",
        peakPct: 30,
        lastPct: 30,
        peakHeldCount: 3,
        lastHeldCount: 3,
      },
    ]);

    // The zone's first change of the start day writes no row for the day
    // before history began.
    await setup.clearZoneDays();
    vi.setSystemTime(at("2026-12-10", 16));
    await takeFirstOut(stored);
    expect(await monthSlots(setup.world)).toEqual({
      "2026-12": { 10: [30, 20] },
    });
    expect((await stats())["2026-12-10|ALL"]).toEqual({
      palletsIn: 3,
      palletsOut: 1,
    });
    expect(await zoneDays()).toEqual([
      {
        businessDate: "2026-12-10",
        peakPct: 30,
        lastPct: 20,
        peakHeldCount: 3,
        lastHeldCount: 2,
      },
    ]);
  });

  it("writes the day before a zone's first change just after midnight", async () => {
    vi.setSystemTime(at("2026-12-31", 9));
    const setup = await setupWorld();
    const { world: w, warehouseId, zoneDays } = setup;
    const stored = await storePallets(setup.world);
    // History started on the 31st; the zone then sat unchanged all day.
    await setup.clearZoneDays();
    await clearMonths(w);
    vi.setSystemTime(at("2027-01-01", 0, 1));
    await takeFirstOut(stored);
    const yesterday = {
      businessDate: "2026-12-31",
      peakPct: 30,
      lastPct: 30,
      peakHeldCount: 3,
      lastHeldCount: 3,
    };
    const today = {
      businessDate: "2027-01-01",
      peakPct: 30,
      lastPct: 20,
      peakHeldCount: 3,
      lastHeldCount: 2,
    };
    expect(await zoneDays()).toEqual([yesterday, today]);
    expect(await monthSlots(w)).toEqual({
      "2026-12": { 31: [30, 30] },
      "2027-01": { 1: [30, 20] },
    });
    // The 00:05 sweep then finds the 31st written and leaves it.
    vi.setSystemTime(at("2027-01-01", 0, 5));
    expect(
      await w.t.mutation(
        internal.finishedGoods.dailyHistorySweep.carryForward,
        {
          warehouseId,
          businessDate: "2026-12-31",
        },
      ),
    ).toEqual({ written: 0, isDone: true });
    expect(await zoneDays()).toEqual([yesterday, today]);
  });
});

describe("pallets that were packed here", () => {
  async function bay() {
    const setup = await setupWorld();
    const { world, warehouseId, buildingId, locationId, productId, pallets } =
      await storePallets(setup.world);
    await usualPallet(world, productId, {
      palletWidthMm: 500,
      palletDepthMm: 800,
      palletHeightMm: 1_000,
    });
    const jobId = await insertPackJob(world, "FO-1", { productId });
    let requests = 0;
    const ask = async (fn: unknown, args: object) => {
      const outcome = await call(world, fn, {
        warehouseId,
        requestId: `bay-${++requests}`,
        ...args,
      });
      expectWritten(outcome);
      return expectAllowed(outcome) as {
        palletIds?: Id<"finishedGoodsPallets">[];
        historyId?: string;
      };
    };
    const takeOut = (palletIds: readonly Id<"finishedGoodsPallets">[]) =>
      ask(handling.takeOut, { buildingId, palletIds, reason: "DAMAGED" });
    // The three that the place came with are out of the way.
    await takeOut(pallets);
    const start = await inAndOut(setup.stats);
    return {
      full: async () => {
        const { palletIds, historyId } = await ask(packing.full, {
          jobId,
          buildingId,
          pieces: 10,
        });
        return { palletId: palletIds![0]!, historyId };
      },
      store: (palletId: string) =>
        ask(handling.putAway, {
          buildingId,
          locationId,
          palletIds: [palletId],
          how: "PLACE",
        }),
      undo: ({ historyId }: { historyId?: string | undefined }) =>
        ask(history.undo, { historyId }),
      takeOut: (palletId: Id<"finishedGoodsPallets">) => takeOut([palletId]),
      /** By day, less what the start day had before the first Full. */
      counted: async () => {
        const days = await inAndOut(setup.stats);
        const first = "2026-12-10";
        return {
          ...days,
          [first]: days[first]!.map((n, i) => n - start[first]![i]!),
        };
      },
    };
  }
  const inAndOut = async (
    stats: Awaited<ReturnType<typeof setupWorld>>["stats"],
  ): Promise<Record<string, number[]>> =>
    Object.fromEntries(
      Object.entries(await stats()).map(([key, row]) => {
        const { palletsIn = 0, palletsOut = 0 } = row as Record<string, number>;
        return [key.split("|")[0]!, [palletsIn, palletsOut]];
      }),
    );

  it("come in on the day of Full, not on the day they are stored", async () => {
    const { full, store, undo, counted } = await bay();
    const { palletId } = await full();
    expect(await counted()).toEqual({ "2026-12-10": [1, 0] });
    vi.setSystemTime(at("2026-12-11", 9));
    const stored = await store(palletId);
    expect(await counted()).toEqual({ "2026-12-10": [1, 0] });
    await undo(stored);
    expect(await counted()).toEqual({ "2026-12-10": [1, 0] });
  });

  it("were never there when Full is undone, also a day later", async () => {
    const { full, undo, counted } = await bay();
    await full();
    const wrong = await full();
    expect(await counted()).toEqual({ "2026-12-10": [2, 0] });
    vi.setSystemTime(at("2026-12-11", 9));
    await undo(wrong);
    expect(await counted()).toEqual({ "2026-12-10": [1, 0] });
  });

  it("go out once, with or without a spot, so in and out stay equal", async () => {
    const { full, store, takeOut, undo, counted } = await bay();
    const waiting = await full();
    const stored = await full();
    vi.setSystemTime(at("2026-12-11", 9));
    await store(stored.palletId);
    vi.setSystemTime(at("2026-12-12", 9));
    await takeOut(waiting.palletId);
    const gone = await takeOut(stored.palletId);
    expect(await counted()).toEqual({
      "2026-12-10": [2, 0],
      "2026-12-12": [0, 2],
    });
    vi.setSystemTime(at("2026-12-13", 9));
    await undo(gone);
    expect(await counted()).toEqual({
      "2026-12-10": [2, 0],
      "2026-12-12": [0, 1],
    });
  });
});

async function takeFirstOut({
  world,
  warehouseId,
  buildingId,
  pallets,
}: Awaited<ReturnType<typeof storePallets>>) {
  expectWritten(
    await call(world, handling.takeOut, {
      warehouseId,
      buildingId,
      requestId: "take-out",
      palletIds: [pallets[0]!],
      reason: "SAMPLE",
    }),
  );
}

describe("carrying unchanged zones forward", () => {
  it("writes each unchanged zone once per day, however often it runs", async () => {
    const setup = await setupWorld();
    const { world: w, warehouseId, zoneDays } = setup;
    const { zoneId } = await storePallets(setup.world);
    const steady = (businessDate: string) => ({
      businessDate,
      peakPct: 30,
      lastPct: 30,
      peakHeldCount: 3,
      lastHeldCount: 3,
    });
    const changedDay = (await zoneDays())[0]!;

    // 00:05 on the 12th: the 11th passed without a change.
    vi.useFakeTimers();
    vi.setSystemTime(at("2026-12-12", 0, 5));
    for (let run = 0; run < 2; run++) {
      await w.t.mutation(internal.finishedGoods.dailyHistorySweep.sweep, {});
      await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    }
    expect(await zoneDays()).toEqual([changedDay, steady("2026-12-11")]);

    const carry = (businessDate: string) =>
      w.t.mutation(internal.finishedGoods.dailyHistorySweep.carryForward, {
        warehouseId,
        businessDate,
      });
    // A day with a row, a day before history began, and an organisation
    // whose history has not started stay as they are.
    expect(await carry("2026-12-11")).toEqual({ written: 0, isDone: true });
    expect(await carry("2026-12-09")).toEqual({ written: 0, isDone: true });
    expect(await monthSlots(w)).toEqual({
      "2026-12": { 10: [30, 30], 11: [30, 30] },
    });
    expect(
      await w.t.mutation(
        internal.finishedGoods.dailyHistorySweep.carryForward,
        {
          warehouseId: w.warehouses.alphaB,
          businessDate: "2026-12-11",
        },
      ),
    ).toEqual({ written: 0, isDone: true });

    // Without any row, the zone's current occupancy is the day's level.
    await setup.clearZoneDays();
    expect(await carry("2026-12-11")).toEqual({ written: 1, isDone: true });
    expect(await zoneDays()).toEqual([steady("2026-12-11")]);
    expect(
      (
        await w.t.run((ctx) =>
          ctx.db.query("storageZoneDailyOccupancy").first(),
        )
      )?.zoneId,
    ).toBe(zoneId);
  });
});

describe("recording stock each night", () => {
  afterEach(() => {
    stockPage.size = 0;
  });

  // The real page size must stay within the tenant database's page limit.
  it.each([
    ["one job per page", 1],
    ["the real page size", 0],
  ])(
    "counts jobs in stock and old stock per customer once a day (%s)",
    async (_, size) => {
      const {
        world: w,
        warehouseId,
        customerId,
        scan,
        tracked,
        stats,
      } = await setupWorld();
      // 09:00 on the 10th: history starts with two scans.
      await tracked(async (db) => {
        await db.insert(
          "finishedGoodsJobScans",
          scan(1, Date.now(), { customerId }),
        );
        await db.insert("finishedGoodsJobScans", scan(2, Date.now()));
      });
      // Scanned before history began: one still here (old stock at the
      // default 90-day limit), one shipped, one voided, one elsewhere; and
      // one scanned after midnight, which belongs to the next night.
      await w.t.run(async (ctx) => {
        const old = at("2026-09-01", 9);
        for (const row of [
          scan(3, old, { customerId }),
          scan(4, old, { shippedAt: at("2026-12-01", 9) }),
          scan(5, old, { voided: true as const }),
          scan(6, old, { warehouseId: w.warehouses.bravoA }),
          scan(7, at("2026-12-11", 0, 2), { customerId }),
        ])
          await ctx.db.insert("finishedGoodsJobScans", {
            orgId: w.orgA,
            ...row,
          });
      });

      // 00:05 on the 11th; a second run writes nothing.
      stockPage.size = size;
      vi.useFakeTimers();
      vi.setSystemTime(at("2026-12-11", 0, 5));
      for (let run = 0; run < 2; run++) {
        await w.t.mutation(internal.finishedGoods.dailyHistorySweep.sweep, {});
        await w.t.finishAllScheduledFunctions(() => vi.runAllTimers());
      }
      const stock = (warehouse: Id<"warehouses"> = warehouseId) =>
        w.t.run(async (ctx) =>
          (await ctx.db.query("finishedGoodsDailyStock").collect())
            .filter((row) => row.warehouseId === warehouse)
            .map((row) => ({
              key: `${row.businessDate}|${row.customerId === customerId ? "C" : (row.customerId ?? "ALL")}`,
              stockJobs: row.stockJobs,
              oldStockJobs: row.oldStockJobs,
            })),
        );
      expect(await stock()).toEqual([
        { key: "2026-12-10|ALL", stockJobs: 3, oldStockJobs: 1 },
        { key: "2026-12-10|C", stockJobs: 2, oldStockJobs: 1 },
      ]);
      // The other warehouse's row counts its own job.
      expect(await stock(w.warehouses.bravoA)).toEqual([
        { key: "2026-12-10|ALL", stockJobs: 1, oldStockJobs: 1 },
      ]);
      // The day's activity stays in its own rows.
      expect(await stats()).toEqual({
        "2026-12-10|ALL": { jobsIn: 2 },
        "2026-12-10|C": { jobsIn: 1 },
      });

      // A day before history began is never written.
      expect(
        await w.t.mutation(
          internal.finishedGoods.dailyHistorySweep.recordStock,
          { warehouseId, businessDate: "2026-12-09" },
        ),
      ).toEqual({ counted: 0, isDone: true });
    },
  );
});

async function clearMonths(world: ConvexTenantWorld) {
  await world.t.run(async (ctx) => {
    for (const row of await ctx.db
      .query("storageZoneMonthlyOccupancy")
      .collect())
      await ctx.db.delete(row._id);
  });
}

async function monthSlots(world: ConvexTenantWorld) {
  /** Slots that hold a value, as `day-of-month → [peak, last]`. */
  const slots = (row: Doc<"storageZoneMonthlyOccupancy">) =>
    Object.fromEntries(
      row.peakPcts.flatMap((peak, index) =>
        peak === null ? [] : [[index + 1, [peak, row.lastPcts[index]]]],
      ),
    );

  const rows = await world.t.run((ctx) =>
    ctx.db.query("storageZoneMonthlyOccupancy").collect(),
  );
  expect(new Set(rows.map((row) => row.month)).size).toBe(rows.length);
  return Object.fromEntries(rows.map((row) => [row.month, slots(row)]));
}
/** One 1 m × 1 m zone and the occupancy changes the tracker would report for it. */
async function monthlyZone() {
  const { world, warehouseId, zoneDays, clearZoneDays, access } =
    await setupWorld();
  const orgId = world.orgA;
  const zone = await world.t.run(async (ctx) => {
    const seed = dashboardRows(ctx, world);
    const { zoneId } = await seed.zone(await seed.building("M"), "M-Z1", {
      widthMm: 1000,
      depthMm: 1000,
    });
    return (await ctx.db.get(zoneId))!;
  });
  const summary = (pct: number) =>
    occupancySummary(
      warehouseId,
      { buildingId: zone.buildingId, zoneId: zone._id },
      pct * 10_000,
    );
  const occupy = (pct: number) =>
    world.t.run((ctx) =>
      ctx.db.insert("storageZoneOccupancy", { orgId, ...summary(pct) }),
    );
  const stored = (pct: number) =>
    ({
      ...summary(pct),
      _id: "summary" as Id<"storageZoneOccupancy">,
      _creationTime: 0,
      orgId,
    }) as ZoneOccupancySummary;
  /** The zone's occupancy changed from `before` (null: never held) to `after`. */
  const change = (before: number | null, after: number) =>
    world.t.run((ctx) =>
      trackDailyHistory(access(ctx), "Asia/Bangkok").flush([
        {
          zone,
          before: before === null ? null : stored(before),
          after: summary(after),
        },
      ]),
    );

  const carry = (businessDate: string) =>
    world.t.mutation(internal.finishedGoods.dailyHistorySweep.carryForward, {
      warehouseId,
      businessDate,
    });
  return { world, change, occupy, carry, zoneDays, clearZoneDays };
}

describe("monthly zone rollup", () => {
  it("writes the daily peak and last level into the same month slot", async () => {
    const { world, change, zoneDays } = await monthlyZone();
    await change(null, 50);
    vi.setSystemTime(at("2026-12-10", 10));
    await change(50, 97);
    vi.setSystemTime(at("2026-12-10", 15));
    await change(97, 60);

    expect(await monthSlots(world)).toEqual({ "2026-12": { 10: [97, 60] } });
    expect(await zoneDays()).toMatchObject([
      { businessDate: "2026-12-10", peakPct: 97, lastPct: 60 },
    ]);
    // A day full at its peak counts, even though it closed at 60%:
    // once at the default 95%, and not at all under a 98% setting.
    const months = await world.t.run((ctx) =>
      ctx.db.query("storageZoneMonthlyOccupancy").collect(),
    );
    const recorded = recordedDays(months, "2026-12-01", "2026-12-31");
    expect(fullDays(recorded, 95)).toBe(1);
    expect(fullDays(recorded, 98)).toBe(0);
  });

  it("dates months by Bangkok time across the year boundary", async () => {
    const { world, change } = await monthlyZone();
    vi.setSystemTime(at("2026-12-31", 23, 59));
    await change(null, 40);
    // 00:01 on 1 January in Bangkok is still 31 December in UTC.
    vi.setSystemTime(at("2027-01-01", 0, 1));
    expect(new Date(Date.now()).toISOString()).toMatch(/^2026-12-31T17:01/);
    await change(40, 80);
    expect(await monthSlots(world)).toEqual({
      "2026-12": { 31: [40, 40] },
      "2027-01": { 1: [80, 80] },
    });
  });

  it("writes the day before a first change into the previous month", async () => {
    const { world, change, clearZoneDays } = await monthlyZone();
    // History starts on 30 November; the zone then sits at 30% unchanged.
    vi.setSystemTime(at("2026-11-30", 10));
    await change(null, 30);
    await clearZoneDays();
    await clearMonths(world);
    vi.setSystemTime(at("2026-12-01", 0, 1));
    await change(30, 70);
    expect(await monthSlots(world)).toEqual({
      "2026-11": { 30: [30, 30] },
      "2026-12": { 1: [70, 70] },
    });
  });

  it("carries an unchanged day into its month once", async () => {
    const { world, occupy, change, carry } = await monthlyZone();
    await change(null, 60);
    await occupy(60);
    vi.setSystemTime(at("2026-12-12", 0, 5));
    expect(await carry("2026-12-11")).toEqual({ written: 1, isDone: true });
    expect(await carry("2026-12-11")).toEqual({ written: 0, isDone: true });
    expect(await monthSlots(world)).toEqual({
      "2026-12": { 10: [60, 60], 11: [60, 60] },
    });
  });

  it("catches a month up with a day written before the rollup", async () => {
    const { world, change, zoneDays } = await monthlyZone();
    await change(null, 50);
    await clearMonths(world);
    // A change that leaves the day's numbers as they were.
    vi.setSystemTime(at("2026-12-10", 11));
    await change(50, 50);

    expect(await zoneDays()).toEqual([
      {
        businessDate: "2026-12-10",
        peakPct: 50,
        lastPct: 50,
        peakHeldCount: 1,
        lastHeldCount: 1,
      },
    ]);
    expect(await monthSlots(world)).toEqual({ "2026-12": { 10: [50, 50] } });
  });

  it("fills a changed day's month slot in the nightly sweep (the deploy day)", async () => {
    const { world, change, occupy, carry, zoneDays } = await monthlyZone();
    await change(null, 70);
    await occupy(70);
    await clearMonths(world);
    vi.setSystemTime(at("2026-12-11", 0, 5));
    expect(await carry("2026-12-10")).toEqual({ written: 0, isDone: true });
    expect(await zoneDays()).toEqual([
      {
        businessDate: "2026-12-10",
        peakPct: 70,
        lastPct: 70,
        peakHeldCount: 1,
        lastHeldCount: 1,
      },
    ]);
    expect(await monthSlots(world)).toEqual({ "2026-12": { 10: [70, 70] } });
  });
});
