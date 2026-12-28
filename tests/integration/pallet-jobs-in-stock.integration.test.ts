/**
 * What is in stock as the goods move: a job is packed, stored, leaves in parts
 * and comes back, and every page that says what is here, for how long and
 * where follows at once.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as activity from "../../convex/customers/activity";
import * as due from "../../convex/customers/due";
import * as alerts from "../../convex/dashboard/alerts";
import * as spaceInsights from "../../convex/dashboard/spaceInsights";
import * as stock from "../../convex/dashboard/stock";
import { fromLocal } from "../../convex/model/hr/calendar";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type PalletId = Id<"finishedGoodsPallets">;

/** Ten in the morning in Bangkok on a day of 2026. */
const go = (date: string) =>
  vi.setSystemTime(fromLocal(`2026-${date}`, 10 * 60, 420));
const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now(),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  go("06-01");
});
afterEach(() => {
  vi.useRealTimers();
});

let requests = 0;
async function setup() {
  const world = await createStockWorld();
  const { warehouseId, buildingId, products, places } = world;
  await usualPallet(world, products.film);
  const ask = (fn: unknown, args: object) =>
    call(world, fn, { warehouseId, requestId: `s-${++requests}`, ...args });
  const done = async (fn: unknown, args: object) => {
    const answer = await ask(fn, args);
    expectWritten(answer);
    return expectAllowed(answer);
  };
  const jobId = await insertPackJob(world, "FO-1", {
    productId: products.film,
    ordered: 1000,
    perPallet: 400,
    deliveryOn: "2026-12-30",
  });
  const { customerId } = (await world.get(jobId))!;
  const pack = async (pieces: number) =>
    (
      (await done(packing.full, { jobId, buildingId, pieces }))
        .palletIds as PalletId[]
    )[0]!;
  const store = (palletIds: readonly PalletId[], place: "A01" | "A02") =>
    done(handling.putAway, {
      buildingId,
      locationId: places[place].id,
      palletIds,
      how: "PLACE",
    });
  /** They leave on a truck; the answer undoes that in the history. */
  const leave = async (palletIds: readonly PalletId[]) => {
    const shipmentId = expectWritten(
      await ask(loads.put, { buildingId, palletIds }),
    );
    const { historyId } = await done(loads.leave, { shipmentId });
    return () => done(history.undo, { historyId });
  };
  const read = async <T>(fn: unknown, args: object = {}) =>
    expectAllowed(
      await call(world, fn, { warehouseId, today: today(), ...args }),
    ) as T;
  /** Every place that says what is in stock, with its figures. */
  const pages = async () => {
    const aging = await read<{
      total: number;
      oldStock: number;
      oldest: { daysInStock: number; palletsHere: number }[];
    }>(stock.aging);
    const byCustomer = await read<{
      total: number;
      customers: { jobs: number; oldestDays: number }[];
    }>(stock.byCustomer);
    const summary = await read<{ oldStock: { count: number } }>(alerts.summary);
    const work = await read<{ stock: Record<string, unknown> }>(
      due.getCustomerWork,
      { customerId },
    );
    const zone = async (place: "A01" | "A02") => {
      const { jobs } = await read<{
        jobs: {
          capped: boolean;
          count: number;
          oldStock: number;
          oldest: { factoryOrder: string; daysInStock: number }[];
          customers: object[];
        };
      }>(spaceInsights.zone, { zoneId: places[place].zoneId });
      expect(jobs.capped).toBe(false);
      expect(jobs.customers).toHaveLength(jobs.count);
      return jobs.oldest.map((job) => [job.factoryOrder, job.daysInStock]);
    };
    const [oldest] = aging.oldest;
    // One job, however many of its pallets are here: every total agrees.
    expect([aging.total, byCustomer.total, work.stock["jobs"]]).toEqual(
      Array(3).fill(aging.total),
    );
    expect(summary.oldStock.count).toBe(aging.oldStock);
    expect(byCustomer.customers[0]?.oldestDays).toBe(oldest?.daysInStock);
    return {
      jobs: aging.total,
      old: aging.oldStock,
      days: oldest?.daysInStock ?? null,
      pallets: oldest?.palletsHere ?? null,
      A01: await zone("A01"),
      A02: await zone("A02"),
    };
  };
  const happened = async () =>
    (
      await read<{ kind: string; factoryOrders?: string[] }[]>(
        activity.getCustomerActivity,
        { customerId },
      )
    ).map(({ kind, factoryOrders }) => `${kind} ${factoryOrders?.join()}`);
  return { world, jobId, pack, store, leave, pages, happened };
}

const NOTHING = {
  jobs: 0,
  old: 0,
  days: null,
  pallets: null,
  A01: [],
  A02: [],
};

it("counts a job once from its first pallet until all of it left, wherever its pallets stand", async () => {
  const { pack, store, leave, pages, happened } = await setup();
  // Added, but nothing is made: there is nothing in stock.
  expect(await pages()).toEqual(NOTHING);
  expect(await happened()).toEqual([]);

  const first = [await pack(400), await pack(400)];
  // By the wrapping machine they are in stock, and in no zone yet.
  expect(await pages()).toEqual({ ...NOTHING, jobs: 1, days: 0, pallets: 2 });
  expect(await happened()).toEqual(["SCANNED FO-1"]);

  go("06-03");
  await store([first[0]!], "A01");
  await store([first[1]!], "A02");
  const last = await pack(200);
  await store([last], "A02");
  expect(await pages()).toEqual({
    jobs: 1,
    old: 0,
    // Since the first pallet, not since it was put away.
    days: 2,
    pallets: 3,
    A01: [["FO-1", 2]],
    A02: [["FO-1", 2]],
  });

  // Old after a while, in the zone as well.
  go("12-01");
  const old = {
    jobs: 1,
    old: 1,
    days: 183,
    pallets: 3,
    A01: [["FO-1", 183]],
    A02: [["FO-1", 183]],
  };
  expect(await pages()).toEqual(old);

  // A part leaves: the rest is still here, and nothing else happened.
  await leave([first[0]!]);
  const rest = { ...old, pallets: 2, A01: [] };
  expect(await pages()).toEqual(rest);
  expect(await happened()).toEqual(["SCANNED FO-1"]);

  const undo = await leave([first[1]!, last]);
  expect(await pages()).toEqual(NOTHING);
  expect(await happened()).toEqual(["SHIPPED FO-1", "SCANNED FO-1"]);

  // The truck is undone days later: they are here again, as old as they are.
  go("12-04");
  await undo();
  expect(await pages()).toMatchObject({ jobs: 1, old: 1, days: 186 });
  expect(await happened()).toEqual(["SCANNED FO-1"]);
});

it("leaves a plain pallet of the same zone out, and says when a zone holds too many to look through", async () => {
  const { world, pack, store, pages } = await setup();
  await store([await pack(400)], "A01");
  const plain = await world.pallet({ at: ["A01", 1, 0] });
  expect((await pages()).A01).toEqual([["FO-1", 0]]);

  await world.t.run(async (ctx) => {
    const placement = await ctx.db
      .query("finishedGoodsPlacements")
      .filter((q) => q.eq(q.field("palletId"), plain))
      .first();
    const { _id, _creationTime, ...row } = placement!;
    for (let i = 0; i < 499; i += 1)
      await ctx.db.insert("finishedGoodsPlacements", row);
  });
  const answer = expectAllowed(
    await call(world, spaceInsights.zone, {
      warehouseId: world.warehouseId,
      today: today(),
      zoneId: world.places.A01.zoneId,
    }),
  );
  expect(answer["jobs"]).toMatchObject({ capped: true });
});
