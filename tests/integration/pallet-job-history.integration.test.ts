/**
 * Jobs on pallets in the daily history: in on the day of the first pallet,
 * shipped on the day the last one left, on time or late by the date it had
 * then. Whatever is taken back leaves the days as they were, and the jobs from
 * before this are added once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type * as DailyStock from "../../convex/lib/dailyStock";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../convex/model/dashboard/settings";
import { fromLocal } from "../../convex/model/hr/calendar";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobShipments from "../../convex/finishedGoods/jobShipments";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as returns from "../../convex/stock/returns";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

/** A page small enough to go through in a test; 0 keeps the real one. */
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

type PalletId = Id<"finishedGoodsPallets">;
type JobId = Id<"stockPackJobs">;
type CustomerId = Id<"customers">;

/** Ten in the morning in Bangkok on a day of December 2026. */
const at = (day: number, hour = 10) =>
  fromLocal(`2026-12-${String(day).padStart(2, "0")}`, hour * 60, 420);
const go = (day: number, hour?: number) => vi.setSystemTime(at(day, hour));
const date = (day: number) => `2026-12-${String(day).padStart(2, "0")}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  go(1);
});
afterEach(() => {
  vi.useRealTimers();
});

let requests = 0;
async function setup() {
  const world = await createStockWorld({
    modules: {
      "../convex/finishedGoods/palletJobHistory.ts": () =>
        import("../../convex/finishedGoods/palletJobHistory"),
      "../convex/finishedGoods/dailyHistorySweep.ts": () =>
        import("../../convex/finishedGoods/dailyHistorySweep"),
    },
  });
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object) =>
    call(world, fn, { warehouseId, requestId: `h-${++requests}`, ...args });
  const done = async (fn: unknown, args: object) => {
    const answer = await ask(fn, args);
    expectWritten(answer);
    return expectAllowed(answer);
  };
  /** 1,000 pieces on three pallets, for the 10th. */
  const job = (number: string, more: object = {}) =>
    insertPackJob(world, number, {
      productId: products.film,
      ordered: 1000,
      perPallet: 400,
      deliveryOn: date(10),
      ...more,
    });
  const pack = async (jobId: JobId, pieces: number) =>
    (
      (await done(packing.full, { jobId, buildingId, pieces }))
        .palletIds as PalletId[]
    )[0]!;
  const packAll = async (jobId: JobId) => [
    await pack(jobId, 400),
    await pack(jobId, 400),
    await pack(jobId, 200),
  ];
  /**
   * A truck leaves with them. It can be taken back, by its own button or (as
   * days later) in the history; then they are on it still and it can leave.
   */
  const leave = async (palletIds: readonly PalletId[]) => {
    const shipmentId = expectWritten(
      await ask(loads.put, { buildingId, palletIds }),
    );
    const { historyId } = await done(loads.leave, { shipmentId });
    return {
      takeBack: () => done(loads.takeBack, { shipmentId }),
      undo: () => done(history.undo, { historyId }),
      again: async () => {
        const left = await done(loads.leave, { shipmentId });
        return () => done(history.undo, { historyId: left.historyId });
      },
    };
  };
  const row = async (jobId: JobId) => (await world.get(jobId))!;
  const change = async (jobId: JobId, set: object) =>
    done(jobs.change, { jobId, rev: (await row(jobId)).updatedAt, ...set });
  const finish = async (jobId: JobId) =>
    done(jobs.finish, { jobId, rev: (await row(jobId)).updatedAt });
  /**
   * The days as `day|customer` → its counts that are not 0, without the
   * pallets: those count for themselves.
   */
  const days = async () => {
    const names = new Map(
      (await world.rows("customers")).map(({ _id, code }) => [_id, code]),
    );
    return Object.fromEntries(
      (await world.rows("finishedGoodsDailyStats"))
        .map((stats): [string, object] => [
          `${stats.businessDate.slice(-2)}|${stats.customerId ? names.get(stats.customerId) : "ALL"}`,
          Object.fromEntries(
            Object.entries(stats).filter(
              ([key, value]) =>
                typeof value === "number" &&
                value !== 0 &&
                !key.startsWith("_") &&
                !key.startsWith("pallets"),
            ),
          ),
        ])
        .filter(([, counts]) => Object.keys(counts).length),
    );
  };
  const run = async (
    which: "fill" | "takeBack",
    args: { chain?: boolean; all?: boolean } = {},
  ) => {
    const done = await world.t.mutation(
      internal.finishedGoods.palletJobHistory[which],
      args,
    );
    await world.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    return done;
  };
  return {
    world,
    ask,
    done,
    job,
    pack,
    packAll,
    leave,
    row,
    change,
    finish,
    days,
    run,
  };
}
type World = Awaited<ReturnType<typeof setup>>;

/** The same counts for all customers and for one. */
const both = (day: number, counts: object, customer = "C-FO-1") => ({
  [`${String(day).padStart(2, "0")}|ALL`]: counts,
  [`${String(day).padStart(2, "0")}|${customer}`]: counts,
});
const SHIPPED = { jobsShipped: 1, shippedOnTime: 1 };

describe("a job on pallets in the daily history", () => {
  it("is in on the day of its first pallet and on time on the day its last one left", async () => {
    const { job, pack, leave, days } = await setup();
    const jobId = await job("FO-1");
    // A job somebody typed is not here yet.
    expect(await days()).toEqual({});
    const first = await pack(jobId, 400);
    go(2);
    const second = await pack(jobId, 400);
    const third = await pack(jobId, 200);
    const packed = both(1, { jobsIn: 1 });
    expect(await days()).toEqual(packed);

    go(5);
    await leave([first, second]);
    expect(await days()).toEqual(packed);
    // On the day itself is on time.
    go(10, 23);
    await leave([third]);
    expect(await days()).toEqual({
      ...packed,
      ...both(10, { ...SHIPPED, daysInStockSum: 9 }),
    });
  });

  it("is late by the days after its date, by the clock of the factory", async () => {
    const { job, packAll, leave, days } = await setup();
    const pallets = await packAll(await job("FO-1"));
    // One in the morning on the 13th is still the 12th in UTC.
    go(13, 1);
    await leave(pallets);
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }),
      ...both(13, {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 3,
        daysInStockSum: 12,
      }),
    });
  });

  it("goes back to what it was when the truck is taken back, that day or later", async () => {
    const { job, packAll, leave, days } = await setup();
    const pallets = await packAll(await job("FO-1"));
    const other = await packAll(await job("FO-2", { deliveryOn: date(3) }));
    go(5);
    await leave(other);
    const before = await days();
    const truck = await leave(pallets);
    const left = await days();
    expect(left).not.toEqual(before);
    await truck.takeBack();
    expect(await days()).toEqual(before);

    const undo = await truck.again();
    expect(await days()).toEqual(left);
    go(9);
    await undo();
    expect(await days()).toEqual(before);

    // It counts on the day it really left.
    go(12);
    await truck.again();
    expect(await days()).toEqual({
      ...before,
      ...both(12, {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 2,
        daysInStockSum: 11,
      }),
    });
  });

  it("closed with less than ordered counts on the day the last pallet left, not the day it was closed", async () => {
    const { job, pack, leave, days, finish } = await setup();
    const jobId = await job("FO-1");
    const pallet = await pack(jobId, 400);
    go(9);
    await leave([pallet]);
    expect(await days()).toEqual(both(1, { jobsIn: 1 }));
    go(15);
    await finish(jobId);
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }),
      ...both(9, { ...SHIPPED, daysInStockSum: 8 }),
    });
  });

  it("opened again is not shipped any more, until the rest left too", async () => {
    const { job, pack, leave, days, change } = await setup();
    const jobId = await job("FO-1", { ordered: 400 });
    go(4);
    await leave([await pack(jobId, 400)]);
    go(6);
    await change(jobId, { ordered: 600 });
    expect(await days()).toEqual(both(4, { jobsIn: 1 }));
    go(11);
    await leave([await pack(jobId, 200)]);
    expect(await days()).toEqual({
      ...both(4, { jobsIn: 1 }),
      ...both(11, {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 1,
        daysInStockSum: 7,
      }),
    });
  });

  it("keeps on time or late when its date is changed after it left, and follows its customer", async () => {
    const { world, job, packAll, leave, days, change } = await setup();
    const jobId = await job("FO-1");
    // While it is here the date is still free to change.
    const pallets = await packAll(jobId);
    await change(jobId, { deliveryOn: date(4) });
    go(5);
    const truck = await leave(pallets);
    const late = { jobsShipped: 1, shippedLate: 1, daysLateSum: 1 };
    const left = {
      ...both(1, { jobsIn: 1 }),
      ...both(5, { ...late, daysInStockSum: 4 }),
    };
    expect(await days()).toEqual(left);
    await change(jobId, { deliveryOn: date(20) });
    expect(await days()).toEqual(left);

    const other = await insertPackJob(world, "FO-9", {
      productId: world.products.film,
    });
    const { customerId } = (await world.get(other))!;
    await change(jobId, { customerId });
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }, "C-FO-9"),
      ...both(5, { ...late, daysInStockSum: 4 }, "C-FO-9"),
    });

    // It left again after all: now by the date it has now.
    await truck.undo();
    go(6);
    await truck.again();
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }, "C-FO-9"),
      ...both(6, { ...SHIPPED, daysInStockSum: 5 }, "C-FO-9"),
    });
  });

  it("stays late when it is opened and closed again without another truck", async () => {
    const { job, packAll, leave, days, change } = await setup();
    const jobId = await job("FO-1", { deliveryOn: date(4) });
    const pallets = await packAll(jobId);
    go(6);
    await leave(pallets);
    const late = await days();
    expect(late).toMatchObject({
      "06|ALL": { jobsShipped: 1, shippedLate: 1, daysLateSum: 2 },
    });
    // More was ordered, for a later day, and then not after all.
    await change(jobId, { ordered: 1200 });
    expect(await days()).toEqual(both(1, { jobsIn: 1 }));
    go(7);
    await change(jobId, { deliveryOn: date(20) });
    await change(jobId, { ordered: 1000 });
    expect(await days()).toEqual(late);
  });

  it("closed short after its date was moved, is late by the date its last truck had", async () => {
    const { job, pack, leave, days, change, finish } = await setup();
    const jobId = await job("FO-1", { deliveryOn: date(4) });
    const pallet = await pack(jobId, 400);
    go(5);
    await leave([pallet]);
    go(6);
    await change(jobId, { deliveryOn: date(20) });
    await finish(jobId);
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }),
      ...both(5, {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 1,
        daysInStockSum: 4,
      }),
    });
  });

  it("judges only a new last truck by the date of that moment", async () => {
    const { job, pack, leave, days, change, finish } = await setup();
    const jobId = await job("FO-1", { deliveryOn: date(4) });
    const [first, second] = [await pack(jobId, 400), await pack(jobId, 400)];
    go(5);
    await leave([first]);
    await change(jobId, { deliveryOn: date(20) });
    go(8);
    const truck = await leave([second]);
    const rev = await finish(jobId);
    expect(rev.written).toBe(true);
    expect(await days()).toMatchObject({
      "08|ALL": { ...SHIPPED, daysInStockSum: 7 },
    });
    // It leaves another time: that is a new truck again.
    await truck.undo();
    await change(jobId, { deliveryOn: date(7) });
    go(9);
    await truck.again();
    expect(await days()).toMatchObject({
      "09|ALL": { jobsShipped: 1, shippedLate: 1, daysLateSum: 2 },
    });
  });

  it("judges by the truck before again when the last one is taken back", async () => {
    const { world, job, pack, leave, days, done, change, finish } =
      await setup();
    const jobId = await job("FO-1", { deliveryOn: date(4) });
    const [first, second] = [await pack(jobId, 400), await pack(jobId, 400)];
    go(5);
    await leave([first]);
    await change(jobId, { deliveryOn: date(20) });
    go(8);
    const truck = await leave([second]);
    go(9);
    await truck.undo();
    await done(handling.takeOut, {
      buildingId: world.buildingId,
      palletIds: [second],
      reason: "DAMAGED",
    });
    await finish(jobId);
    expect(await days()).toEqual({
      ...both(1, { jobsIn: 1 }),
      ...both(5, {
        jobsShipped: 1,
        shippedLate: 1,
        daysLateSum: 1,
        daysInStockSum: 4,
      }),
    });
  });

  it("is in on the day of the first pallet that still counts", async () => {
    const { world, job, pack, leave, days, done, finish } = await setup();
    const jobId = await job("FO-1", { ordered: 500 });
    const { historyId } = await done(packing.full, {
      jobId,
      buildingId: world.buildingId,
      pieces: 100,
    });
    go(3);
    const pallets = [await pack(jobId, 400)];
    expect(await days()).toEqual(both(1, { jobsIn: 1 }));
    await done(history.undo, { historyId });
    expect(await days()).toEqual(both(3, { jobsIn: 1 }));
    go(6);
    await leave(pallets);
    await finish(jobId);
    expect(await days()).toEqual({
      ...both(3, { jobsIn: 1 }),
      ...both(6, { ...SHIPPED, daysInStockSum: 3 }),
    });
  });

  it("starts the history of a warehouse with its first pallet, not when it is typed", async () => {
    const { world, ask, job, pack, days, change } = await setup();
    const starts = async () =>
      (await world.rows("finishedGoodsHistoryStarts")).map(
        ({ startedAt }) => startedAt,
      );
    await world.t.run(async (ctx) => {
      for (const start of await ctx.db
        .query("finishedGoodsHistoryStarts")
        .collect())
        await ctx.db.delete(start._id);
    });
    const other = (await world.get(await job("FO-0")))!.customerId;
    const typed = expectWritten(
      await ask(jobs.create, {
        number: "FO-1",
        customerId: other,
        productId: world.products.film,
        ordered: 1000,
        perPallet: 400,
        deliveryOn: date(10),
      }),
    ) as JobId;
    const { customerId } = (await world.get(await job("FO-2")))!;
    await change(typed, { customerId, deliveryOn: date(12) });
    expect(await starts()).toEqual([]);
    go(3);
    await pack(typed, 400);
    expect(await starts()).toEqual([at(3)]);
    expect(await days()).toEqual(both(3, { jobsIn: 1 }, "C-FO-2"));
  });

  it("is never in or shipped when it is cancelled, or when all it had is undone or lost", async () => {
    const { world, job, pack, done, days, finish } = await setup();
    await finish(await job("FO-1"));
    expect(await days()).toEqual({});

    const jobId = await job("FO-2");
    const { buildingId } = world;
    const { historyId } = await done(packing.full, {
      jobId,
      buildingId,
      pieces: 400,
    });
    expect(await days()).toEqual(both(1, { jobsIn: 1 }, "C-FO-2"));
    go(2);
    await done(history.undo, { historyId });
    expect(await days()).toEqual({});

    const palletId = await pack(jobId, 400);
    expect(await days()).toEqual(both(2, { jobsIn: 1 }, "C-FO-2"));
    await done(handling.takeOut, {
      buildingId,
      palletIds: [palletId],
      reason: "DAMAGED",
    });
    expect(await days()).toEqual({});
  });

  it("stays shipped when the customer sends a part back", async () => {
    const { world, job, packAll, leave, days, done, row } = await setup();
    const jobId = await job("FO-1");
    const pallets = await packAll(jobId);
    go(5);
    await leave(pallets);
    const left = await days();
    go(8);
    const [dispatch] = await world.rows("stockDispatches");
    await done(returns.comeBack, {
      dispatchId: dispatch!._id,
      lines: [{ palletId: pallets[0], pieces: 100 }],
      reason: "DAMAGED",
      hold: true,
    });
    expect(await days()).toEqual(left);
    expect(await row(jobId)).toMatchObject({ status: "CLOSED", left: 1000 });
  });

  it("counts each of two jobs once when one truck takes both, beside a sheet", async () => {
    const { world, job, packAll, leave, days, done } = await setup();
    await done(jobScans.saveJobScans, {
      locationText: "Loose",
      items: [
        {
          factoryOrder: "SHEET-1",
          productBarcodeText: "FILM",
          quantity: 10,
          source: "MANUAL",
        },
      ],
    });
    const one = await packAll(await job("FO-1"));
    const two = await packAll(await job("FO-2", { deliveryOn: date(3) }));
    go(4);
    const [sheet] = await world.rows("finishedGoodsJobScans");
    await done(jobShipments.shipJobScans, {
      ids: [sheet!._id],
      expectedVersions: [{ id: sheet!._id, version: sheet!.version ?? 1 }],
    });
    await leave([...one, ...two]);
    const { "01|ALL": first, "04|ALL": second } = await days();
    expect(first).toEqual({ jobsIn: 3 });
    expect(second).toEqual({
      jobsShipped: 3,
      shippedOnTime: 1,
      shippedLate: 1,
      daysLateSum: 1,
      daysInStockSum: 9,
    });
  });
});

describe("the stock counted each night", () => {
  afterEach(() => {
    stockPage.size = 0;
  });

  it.each([
    ["one job per page", 1],
    ["the real page size", 0],
  ])(
    "has the jobs with a pallet here, after the sheets (%s)",
    async (_, size) => {
      const { world, job, pack, packAll, leave, done } = await setup();
      await world.t.run((ctx) =>
        ctx.db.insert("dashboardSettings", {
          orgId: world.orgA,
          warehouseId: world.warehouseId,
          ...DEFAULT_DASHBOARD_SETTINGS,
          oldStockDays: 5,
          version: 1,
          updatedAt: 1,
          updatedByUserId: world.userA,
        }),
      );
      await done(jobScans.saveJobScans, {
        locationText: "Loose",
        items: [
          {
            factoryOrder: "SHEET-1",
            productBarcodeText: "FILM",
            quantity: 10,
            source: "MANUAL",
          },
        ],
      });
      // Old and partly gone; old and all gone; here for a day; nothing packed.
      const [first] = await packAll(await job("FO-1"));
      await leave([first!]);
      await leave(await packAll(await job("FO-2")));
      go(9);
      await pack(await job("FO-3"), 400);
      await job("FO-4");
      // After midnight: this one belongs to the next night.
      vi.setSystemTime(at(10, 0) + 60_000);
      await pack(await job("FO-5"), 400);

      stockPage.size = size;
      vi.setSystemTime(at(10, 0) + 300_000);
      for (let run = 0; run < 2; run++) {
        await world.t.mutation(
          internal.finishedGoods.dailyHistorySweep.sweep,
          {},
        );
        await world.t.finishAllScheduledFunctions(() => vi.runAllTimers());
      }
      const names = new Map(
        (await world.rows("customers")).map(({ _id, code }) => [_id, code]),
      );
      const nights = (await world.rows("finishedGoodsDailyStock"))
        .filter(({ warehouseId }) => warehouseId === world.warehouseId)
        .map((night) => [
          `${night.businessDate.slice(-2)}|${night.customerId ? names.get(night.customerId) : "ALL"}`,
          { stock: night.stockJobs, old: night.oldStockJobs },
        ]);
      expect(nights).toHaveLength(3);
      expect(Object.fromEntries(nights)).toEqual({
        "09|ALL": { stock: 3, old: 2 },
        "09|C-FO-1": { stock: 1, old: 1 },
        "09|C-FO-3": { stock: 1, old: 0 },
      });
    },
  );
});

/** Two jobs that left before anybody counted, one that is here, one cancelled. */
async function before(world: World) {
  const { job, packAll, pack, leave, finish, days } = world;
  const onTime = await packAll(await job("FO-1"));
  const late = await packAll(await job("FO-2", { deliveryOn: date(3) }));
  const here = await job("FO-3");
  const pallets = [await pack(here, 400)];
  await finish(await job("FO-4"));
  go(5);
  await leave(onTime);
  await leave(late);
  const counted = await days();
  await forget(world);
  return { here, pallets, counted, sheets: await days() };
}

/** As it was before jobs on pallets were counted: only the pallets are. */
const forget = ({ world }: World) =>
  world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("stockPackJobs").collect())
      await ctx.db.patch(row._id, { counted: undefined });
    for (const row of await ctx.db.query("finishedGoodsDailyStats").collect())
      await ctx.db.patch(row._id, {
        jobsIn: 0,
        jobsShipped: 0,
        shippedOnTime: 0,
        shippedLate: 0,
        daysLateSum: 0,
        daysInStockSum: 0,
      });
  });

describe("the jobs from before they were counted", () => {
  it("are added once, however often it runs, to what a change would have counted", async () => {
    const world = await setup();
    const { counted, sheets } = await before(world);
    expect(sheets).toEqual({});
    expect(await world.run("fill")).toMatchObject({
      jobs: 4,
      changed: 3,
      isDone: true,
    });
    expect(await world.days()).toEqual(counted);
    expect(await world.run("fill", { chain: true })).toMatchObject({
      changed: 0,
    });
    expect(await world.days()).toEqual(counted);
  });

  it("are taken off again exactly, and only those", async () => {
    const world = await setup();
    const { here, pallets, counted } = await before(world);
    await world.run("fill");
    // This one is counted by the truck itself, not by the backfill.
    const live = await world.packAll(await world.job("FO-5"));
    await world.leave(live);
    const all = await world.days();
    await world.run("takeBack");
    const own = { jobsShipped: 1, shippedOnTime: 1, jobsIn: 1 };
    expect(await world.days()).toEqual(both(5, own, "C-FO-5"));
    // And back: the backfill finds what is missing.
    await world.run("fill");
    expect(await world.days()).toEqual(all);
    await world.run("takeBack", { all: true });
    expect(await world.days()).toEqual({});
    await world.run("fill");
    expect(await world.days()).toEqual(all);

    // A job that was in when it ran, and left later, is still counted once.
    go(7);
    await world.leave(pallets);
    await world.finish(here);
    const later = await world.days();
    expect(later).toMatchObject({
      ...counted,
      "05|ALL": { jobsShipped: 3 },
      "07|C-FO-3": { ...SHIPPED, daysInStockSum: 6 },
    });
    await world.run("fill");
    expect(await world.days()).toEqual(later);
  });

  it("stay whole when a truck left with them since", async () => {
    const world = await setup();
    const { job, pack, packAll, leave, days, run } = world;
    const [all, part, same] = [
      await packAll(await job("FO-1")),
      [await pack(await job("FO-2"), 400)],
      await job("FO-3"),
    ];
    await pack(same, 400);
    await forget(world);
    go(3);
    await run("fill");
    go(5);
    await leave(all);
    await leave(part);
    const left = await days();
    expect(left).toMatchObject({
      "01|ALL": { jobsIn: 3 },
      "05|ALL": { ...SHIPPED, daysInStockSum: 4 },
    });
    // Only the one that did not change since is taken off.
    await run("takeBack", { chain: true });
    const { "01|C-FO-3": _, ...others } = left;
    expect(await days()).toEqual({ ...others, "01|ALL": { jobsIn: 2 } });
    await run("fill");
    expect(await days()).toEqual(left);
  });

  it("never take a sheet's count away when their truck is undone before it ran", async () => {
    const world = await setup();
    const { job, packAll, leave, days } = world;
    const pallets = await packAll(await job("FO-1"));
    go(5);
    const truck = await leave(pallets);
    await forget(world);
    const { customerId } = (await world.world.rows("stockPackJobs"))[0]!;
    await sheetsOn5(world, customerId);
    const sheets = both(5, { ...SHIPPED });
    expect(await days()).toEqual(sheets);
    go(8);
    await truck.undo();
    // Only what is true of the job: it came in on the 1st.
    expect(await days()).toEqual({ ...both(1, { jobsIn: 1 }), ...sheets });
  });

  it("go through in batches and can be stopped and taken up again", async () => {
    const world = await setup();
    const { world: w, days, run } = world;
    const [customerId, productId] = [
      (await w.get(await world.job("FO-1")))!.customerId,
      w.products.film,
    ];
    for (let i = 0; i < 120; i++)
      await insertPackJob(w, `OLD-${i}`, {
        customerId,
        productId,
        status: "CLOSED",
        closedBecause: "ALL_LEFT",
        closedAt: at(4),
        firstPackedAt: at(2),
        lastLeftAt: at(4),
        deliveryOn: date(i % 3 ? 4 : 3),
        ordered: 400,
        left: 400,
        palletsLeft: 1,
        lastNo: 1,
      });
    const first = await run("fill");
    expect(first).toMatchObject({ jobs: 50, changed: 49, isDone: false });
    // Stopped here. From the start again it goes on where nothing is counted.
    expect(await run("fill", { chain: true })).toMatchObject({ changed: 0 });
    const counts = {
      jobsShipped: 120,
      shippedOnTime: 80,
      shippedLate: 40,
      daysLateSum: 40,
      daysInStockSum: 240,
    };
    expect(await days()).toEqual({
      ...both(2, { jobsIn: 120 }),
      ...both(4, counts),
    });
    await run("takeBack", { chain: true });
    expect(await days()).toEqual({});
  });
});

/** What a sheet of this customer that left on time on the 5th counted. */
const sheetsOn5 = ({ world }: World, customerId: CustomerId) =>
  world.t.run(async (ctx) => {
    const rows = await ctx.db.query("finishedGoodsDailyStats").collect();
    for (const row of rows) await ctx.db.delete(row._id);
    for (const more of [{}, { customerId }])
      await ctx.db.insert("finishedGoodsDailyStats", {
        orgId: world.orgA,
        warehouseId: world.warehouseId,
        businessDate: date(5),
        jobsIn: 0,
        jobsShipped: 1,
        shippedOnTime: 1,
        shippedLate: 0,
        daysLateSum: 0,
        daysInStockSum: 0,
        palletsIn: 0,
        palletsOut: 0,
        ...more,
      } satisfies Omit<
        Doc<"finishedGoodsDailyStats">,
        "_id" | "_creationTime"
      >);
  });
