/**
 * Trucks leave with parts of jobs over many days and come back in any order,
 * pallets get lost, dates and amounts are changed. The days always say what
 * the pallets and the trucks that count now say. For a long run:
 * `SEEDS=500 pnpm exec vitest run <this file>`.
 */
import { afterEach, expect, it, vi } from "vitest";

import type { TableNames } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { chance } from "../fixtures/chance";
import { jobDays } from "../fixtures/job-days";
import { insertPackJob, usualPallet } from "../fixtures/pack-jobs";
import { call, createStockWorld, DAY } from "../fixtures/stock-world";

const SEEDS = Number(process.env.SEEDS ?? 40);
const STEPS = Number(process.env.STEPS ?? 40);
const FROM = Number(process.env.FROM ?? 1);
const START = Date.parse("2026-12-01T08:00:00+07:00");
const dates = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
const day = (days: number) => dates.format(Date.now() + days * DAY);
afterEach(() => void vi.useRealTimers());

async function work(seed: number, happened: Set<string>) {
  const { below, likely, one, some } = chance(seed);
  vi.setSystemTime(START);
  const world = await createStockWorld();
  const { warehouseId, buildingId, products } = world;
  await usualPallet(world, products.film);
  const rows = async () =>
    ({
      stockPackJobs: await world.rows("stockPackJobs"),
      stockPalletLines: await world.rows("stockPalletLines"),
      finishedGoodsPallets: await world.rows("finishedGoodsPallets"),
      stockDispatches: await world.rows("stockDispatches"),
      finishedGoodsDailyStats: await world.rows("finishedGoodsDailyStats"),
      finishedGoodsCountedJobs: await world.rows("finishedGoodsCountedJobs"),
      stockHistory: await world.rows("stockHistory"),
      stockShipments: await world.rows("stockShipments"),
    }) satisfies Partial<Record<TableNames, unknown>>;
  const made = { productId: products.film, ordered: 300, perPallet: 100 };
  const first = await insertPackJob(world, "FO-1", {
    ...made,
    deliveryOn: day(2),
  });
  const { customerId } = (await world.get(first))!;
  await insertPackJob(world, "FO-2", {
    ...made,
    customerId,
    deliveryOn: day(4),
  });
  let requests = 0;
  const run = async (fn: unknown, args: object) => {
    try {
      const answer = (await call(world, fn, {
        warehouseId,
        requestId: `t-${++requests}`,
        ...args,
      })) as { value: { written: boolean; documentId: string } };
      return answer.value;
    } catch (error) {
      // Undoing what something else was built on is refused.
      if (!(error as { data?: unknown }).data) throw error;
      return null;
    }
  };
  const mistakes = jobDays();
  let before = await rows();
  for (let step = 0; step < STEPS; step++) {
    vi.setSystemTime(START + step * (DAY / 4));
    const here = before.finishedGoodsPallets
      .filter(({ retiredAt }) => retiredAt === undefined)
      .map(({ _id }) => _id);
    const job = one(before.stockPackJobs)!;
    const other = before.stockPackJobs.find(({ _id }) => _id !== job._id)!;
    const change = (set: object) =>
      run(jobs.change, { jobId: job._id, rev: job.updatedAt, ...set });
    const undoable = before.stockHistory.filter(
      ({ undoId, undoneAt }) => undoId && undoneAt === undefined,
    );
    const back = one(
      likely(0.7)
        ? undoable.filter(({ kind }) => kind === "SHIPPED")
        : undoable,
    );
    const waits = before.stockShipments.find(
      ({ status }) => status === "LOADING",
    );
    const what = one([
      "pack",
      "pack",
      "leave",
      "leave",
      "undo",
      "undo",
      "lose",
      "date",
      "ordered",
      "ordered",
      "finish",
    ] as const);
    if (what === "pack")
      await run(packing.full, {
        buildingId,
        jobId: job._id,
        pieces: 100,
        ...(likely(0.3) ? { also: [{ jobId: other._id, pieces: 50 }] } : {}),
        over: 1_000,
      });
    else if (what === "leave" && waits)
      await run(loads.leave, { shipmentId: waits._id });
    else if (what === "leave" && here.length) {
      const on = await run(loads.put, {
        buildingId,
        palletIds: some(here, 2),
        anyway: ["SAME_COLOUR", "OTHER_DAY"],
      });
      if (on?.written) await run(loads.leave, { shipmentId: on.documentId });
    } else if (what === "undo" && back)
      await run(history.undo, { historyId: back._id });
    else if (what === "lose" && here.length)
      await run(handling.takeOut, {
        buildingId,
        palletIds: some(here, 3),
        reason: "DAMAGED",
      });
    else if (what === "date") await change({ deliveryOn: day(below(9) - 4) });
    else if (what === "ordered")
      await change({ ordered: likely(0.6) && job.left ? job.left : 300 });
    else if (what === "finish")
      await run(jobs.finish, { jobId: job._id, rev: job.updatedAt });

    const after = await rows();
    expect(mistakes(after), `seed ${seed}, step ${step}: ${what}`).toEqual([]);
    for (const now of after.stockPackJobs) {
      const was = before.stockPackJobs.find(({ _id }) => _id === now._id)!;
      if (was.firstPackedAt! < now.firstPackedAt!)
        happened.add("first packed on a later day");
      if (was.closedBecause === "ALL_LEFT" && now.status === "OPEN")
        happened.add("opened again");
      if (now.closedBecause !== "ALL_LEFT" || was.status !== "OPEN") continue;
      const palletIds = new Set<string>(
        after.stockPalletLines
          .filter(({ jobId }) => jobId === now._id)
          .map(({ palletId }) => palletId),
      );
      if (
        after.stockDispatches.some(
          ({ undoneAt, sentAt, pallets }) =>
            undoneAt !== undefined &&
            sentAt > now.lastLeftAt! &&
            pallets.some(({ palletId }) => palletIds.has(palletId)),
        )
      )
        happened.add("done with the truck before the last");
      const { judged } = after.finishedGoodsCountedJobs.find(
        ({ jobId }) => jobId === now._id,
      )!;
      if (judged!.at(-1)!.dueOn !== now.deliveryOn)
        happened.add("done by the date that its truck had");
    }
    before = after;
  }
}

it(
  "says on every day what the pallets and the trucks say",
  { timeout: 600_000 },
  async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const happened = new Set<string>();
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      await work(seed, happened);
    if (SEEDS >= 40)
      expect([...happened].sort()).toEqual([
        "done by the date that its truck had",
        "done with the truck before the last",
        "first packed on a later day",
        "opened again",
      ]);
  },
);
