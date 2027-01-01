/**
 * A shipment picks nothing by itself that is kept for a job without a day.
 * One read holds 500 of those jobs; with more of them the pallets say it.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { ORDER_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import * as handling from "../../convex/stock/handling";
import * as jobs from "../../convex/stock/jobs";
import * as packing from "../../convex/stock/packing";
import * as shipments from "../../convex/stock/shipments";
import { chance } from "../fixtures/chance";
import { dashboardRows } from "../fixtures/dashboard-world";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import {
  call,
  createStockWorld,
  expectAllowed,
  expectWritten,
} from "../fixtures/stock-world";

type JobId = Id<"stockPackJobs">;
type PalletId = Id<"finishedGoodsPallets">;
const MANY = 500;
const TODAY = "2026-12-28";
const TOMORROW = "2026-12-29";
const SIZE = { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T09:00:00+07:00`));
});
afterEach(() => void vi.useRealTimers());

async function pickWorld() {
  // Only who has a right on orders makes a job without a day.
  const world = await createStockWorld({ grants: [ORDER_PERMISSION.plan] });
  const { warehouseId, products } = world;
  const film = products.film;
  await usualPallet(world, film);
  const { customerId, buildingId, locationId } = await world.t.run(
    async (ctx) => {
      const rows = dashboardRows(ctx, world);
      const hall = await rows.building("LONG", {
        widthMm: 100_000,
        depthMm: 20_000,
        defaultFloorHeightMm: 6_000,
      });
      const place = await rows.zone(hall, "L01", {
        mode: "SIMPLE",
        widthMm: 60 * SIZE.widthMm,
        load: { ...SIZE, high: 1, columns: 60, rows: 1 },
      });
      return {
        ...place,
        customerId: await rows.customer("C-001", "Siam Print"),
      };
    },
  );
  let requests = 0;
  const ask = (fn: unknown, args: object) =>
    call(world, fn, {
      warehouseId,
      requestId: `many-${(requests += 1)}`,
      ...args,
    });
  const done = async (fn: unknown, args: object) => {
    const answer = await ask(fn, args);
    expectWritten(answer);
    return expectAllowed(answer) as Record<string, unknown>;
  };
  const store = async (palletIds: PalletId[]) => {
    await done(handling.putAway, {
      ...{ buildingId, locationId, palletIds, how: "PLACE" },
    });
    vi.advanceTimersByTime(60_000);
  };
  const job = async (number: string, deliveryOn: string | null) =>
    (
      await done(jobs.create, {
        ...{ number, customerId, productId: film, deliveryOn },
        ...{ ordered: 40_000, perPallet: 400 },
      })
    ).documentId as JobId;
  const pack = async (jobId: JobId, pieces = 400) => {
    const { palletIds } = await done(packing.full, {
      ...{ jobId, buildingId, pieces },
    });
    await store(palletIds as PalletId[]);
    return (palletIds as PalletId[])[0]!;
  };
  const free = async () => {
    const before = new Set(
      (await world.rows("finishedGoodsPallets")).map(({ _id }) => _id),
    );
    await done(handling.addPallets, {
      ...{ buildingId, productId: film, size: SIZE },
      ...{ pieces: 400, piecesPerPallet: 400 },
    });
    const added = (await world.rows("finishedGoodsPallets")).flatMap(
      ({ _id }) => (before.has(_id) ? [] : [_id]),
    );
    await store(added);
    return added[0]!;
  };
  /** Jobs of others without a day. One read holds the oldest 500. */
  const fillers = async (count: number) => {
    const model = await insertPackJob(world, "MODEL", {
      customerId,
      deliveryOn: undefined,
    });
    await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(model))!;
      for (let i = 1; i < count; i += 1)
        await ctx.db.insert("stockPackJobs", {
          ...row,
          number: `OTHER-${i}`,
          numberKey: `OTHER-${i}`,
        });
    });
  };
  const shipment = (quantity: number, unit: "PALLETS" | "PIECES") => ({
    buildingId,
    to: { kind: "CUSTOMER", name: "Siam Print" },
    leavesOn: TOMORROW,
    lines: [{ productId: film, unit, quantity }],
    byHand: [],
  });
  /** What the page shows that it would take, without saving it. */
  const picks = async (quantity: number, unit: "PALLETS" | "PIECES") => {
    const { to: _to, leavesOn: _day, ...asked } = shipment(quantity, unit);
    const { pallets, short } = expectAllowed(
      await call(world, shipments.pick, {
        ...{ warehouseId, today: TODAY },
        ...asked,
      }),
    ) as unknown as {
      pallets: { id: PalletId; pieces: number }[];
      short: { quantity: number }[];
    };
    // By how manieth it was made: the ids of two worlds are not the same.
    const made = (await world.rows("finishedGoodsPallets")).map(
      ({ _id }) => _id,
    );
    return {
      picked: pallets.map(({ id, pieces }) => [made.indexOf(id), pieces]),
      short: short.map(({ quantity: missing }) => missing),
    };
  };
  const booked = async () =>
    (await world.rows("stockShipmentPallets")).flatMap((row) =>
      row.active ? [row.palletId] : [],
    );
  return {
    ...{ world, job, pack, free, fillers, shipment, picks, booked, done },
  };
}

it("books nothing that is kept for a job behind the first 500", async () => {
  const w = await pickWorld();
  await w.fillers(MANY + 1);
  const kept = await w.job("FO-KEPT", null);
  const dated = await w.job("FO-DAY", TOMORROW);
  await w.pack(kept);
  await w.pack(kept);
  const next = [await w.pack(dated), await w.free()];
  await w.done(shipments.save, w.shipment(2, "PALLETS"));
  expect((await w.booked()).sort()).toEqual([...next].sort());
});

it("asks only for open jobs, with many others as with few", async () => {
  const look = async (others: number) => {
    const w = await pickWorld();
    if (others) await w.fillers(others);
    const closed = await w.job("FO-DONE", null);
    await w.pack(closed);
    await w.world.t.run((ctx) => ctx.db.patch(closed, { status: "CLOSED" }));
    return w.picks(1, "PALLETS");
  };
  const few = await look(0);
  expect(few).toEqual({ picked: [[0, 400]], short: [] });
  expect(await look(MANY + 1)).toEqual(few);
});

/** The same jobs, pallets and questions for the same seed. */
async function randomWorld(seed: number, others: number) {
  const { below, likely, one } = chance(seed);
  const w = await pickWorld();
  if (others) await w.fillers(others);
  const all: JobId[] = [];
  for (let i = 0; i < 6; i += 1)
    all.push(await w.job(`FO-${i}`, likely(0.5) ? null : TOMORROW));
  for (let i = 0; i < 24; i += 1)
    if (likely(0.3)) await w.free();
    else await w.pack(one(all)!, likely(0.3) ? 100 + below(300) : 400);
  // Some become one of two jobs, as when rests are put together.
  await w.world.t.run(async (ctx) => {
    for (const line of await ctx.db.query("stockPalletLines").collect()) {
      const other = one(all)!;
      const pallet = await ctx.db.get(line.palletId);
      if (!likely(0.25) || other === line.jobId || !pallet) continue;
      const half = Math.floor(pallet.quantity / 2);
      const { _id, _creationTime, ...row } = line;
      await ctx.db.insert("stockPalletLines", {
        ...row,
        jobId: other,
        no: 900 + below(99),
      });
      await ctx.db.patch(pallet._id, {
        jobs: [
          { jobId: line.jobId, pieces: pallet.quantity - half },
          { jobId: other, pieces: half },
        ],
      });
      const job = (await ctx.db.get(other))!;
      await ctx.db.patch(other, { palletsHere: job.palletsHere + 1 });
    }
  });
  const found = [];
  for (let i = 0; i < 8; i += 1)
    found.push(
      i % 2
        ? await w.picks(1 + below(20), "PALLETS")
        : await w.picks(1 + below(7_000), "PIECES"),
    );
  return found;
}

it.each([1, 2, 3, 4, 5, 6])(
  "picks the same with many jobs as with few, in world %i",
  async (seed) => {
    const few = await randomWorld(seed, 0);
    expect(few.some(({ picked }) => picked.length > 0)).toBe(true);
    expect(await randomWorld(seed, MANY + 1)).toEqual(few);
  },
);
