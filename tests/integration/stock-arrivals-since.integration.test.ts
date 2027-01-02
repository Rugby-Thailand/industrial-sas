/**
 * Changes from before a pallet came back from its customer, the list of
 * trucks that wait after many of them did not leave after all, and what
 * several reasons in one arrival count as.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { expectRefused } from "@tests/fixtures/domain-results";
import { written } from "@tests/fixtures/shared-world";
import { DAY, expectWritten } from "@tests/fixtures/stock-world";
import type { Values } from "@tests/fixtures/truck-world";

const HOUR = 60 * 60 * 1_000;
/** In the morning in Thailand, so that hours later are the same day. */
const START = Date.parse("2026-12-01T01:00:00Z");
type World = Awaited<ReturnType<typeof arrivalWorld>>;
type PalletId = Id<"finishedGoodsPallets">;

const at = (time: number) => vi.setSystemTime(START + time);
const begin = async (rule?: Parameters<typeof arrivalWorld>[0]) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
  return arrivalWorld(rule);
};
afterEach(() => void vi.useRealTimers());

/** All that this truck took of the pallet comes back weeks later. */
const comesBack = async (
  w: World,
  truck: Id<"stockShipments">,
  palletId: PalletId,
  hold: boolean,
) => {
  const [sending] = await w.sendingsOf(truck);
  const { pieces } = sending!.pallets.find((p) => p.palletId === palletId)!;
  const answer = written(
    await w.returning(sending!, [{ palletId, pieces }], hold),
  );
  expect(answer.palletIds).toEqual([palletId]);
  if (hold) expectWritten(await w.release([palletId]));
  return answer;
};
/** The truck did not leave, and it is not on it. */
const unloaded = async (
  w: World,
  shipmentId: Id<"stockShipments">,
  palletId: PalletId,
) => {
  expectWritten(await w.back(shipmentId));
  await w.done(loads.takeOff, { shipmentId, palletIds: [palletId] });
};
/** What the job has left is what the papers say. */
const papersFit = async (w: World) => {
  const out = (await w.world.rows("stockDispatches"))
    .filter(({ undoneAt }) => undoneAt === undefined)
    .flatMap(({ pallets }) => pallets)
    .reduce((sum, { pieces }) => sum + pieces, 0);
  expect((await w.job()).left).toBe(out);
};
/** The page of the change says no, and names the return. */
const namesReturn = async (w: World, entry: unknown, back: Values) =>
  expect(
    await w.read(history.entry, { historyId: entry, today: undefined }),
  ).toMatchObject({
    undo: { code: "CHANGED_SINCE", later: { id: back.historyId } },
  });
const lastEntry = async (w: World, documentId: string) => {
  const subjects = await w.world.rows("stockHistorySubjects");
  return subjects.filter(({ subject }) => subject === documentId).at(-1)!
    .historyId;
};

describe("A change from before the pallet came back", () => {
  it.each([false, true])(
    "keeps a truck that took a part of it (looked at after: %s)",
    async (hold) => {
      const w = await begin("off");
      const p = w.s[0]!;
      const one = await w.sent([p], { pieces: 150 });
      const left = await lastEntry(w, one);
      at(HOUR);
      const two = await w.sent([p]);
      const out = await w.job();
      at(2 * HOUR);
      const back = await comesBack(w, two, p, hold);

      expectRefused(await w.back(one), "CHANGED_SINCE");
      expectRefused(await w.undo({ historyId: left }), "CHANGED_SINCE");
      await namesReturn(w, left, back);
      expect(await w.job()).toEqual(out);
      await papersFit(w);
      if (hold) return;

      // Without the return it is as ever.
      expectWritten(await w.undo(back));
      expect(await w.job()).toEqual(out);
      await unloaded(w, two, p);
      expectWritten(await w.back(one));
      expect(await w.job()).toMatchObject({ here: 1_000, left: 0 });
      expect((await w.world.get(p))!.quantity).toBe(400);
      await w.addsUp();
    },
  );

  it("keeps pieces that were put on it", async () => {
    const w = await begin("off");
    const [p, , q] = w.s;
    await w.store([p!, q!]);
    const merge = written(
      await w.take(q!, 200, { kind: "PALLET", palletId: p }),
    );
    at(HOUR);
    const truck = await w.sent([p!]);
    const out = await w.job();
    at(2 * HOUR);
    const back = await comesBack(w, truck, p!, false);
    expectRefused(await w.undo(merge), "CHANGED_SINCE");
    await namesReturn(w, merge.historyId, back);
    expect(await w.job()).toEqual(out);
    await papersFit(w);

    expectWritten(await w.undo(back));
    await unloaded(w, truck, p!);
    expectWritten(await w.undo(merge));
    expect(await w.job()).toMatchObject({ here: 1_000, left: 0 });
    await w.addsUp();
  });

  it("keeps pieces that were taken off it", async () => {
    const w = await begin("off");
    const p = w.s[0]!;
    const split = written(await w.take(p, 100, { kind: "NEW" }));
    at(HOUR);
    const truck = await w.sent([p]);
    const out = await w.job();
    at(2 * HOUR);
    const back = await comesBack(w, truck, p, false);
    expectRefused(await w.undo(split), "CHANGED_SINCE");
    await namesReturn(w, split.historyId, back);
    expect(await w.job()).toEqual(out);
    await papersFit(w);

    expectWritten(await w.undo(back));
    await unloaded(w, truck, p);
    expectWritten(await w.undo(split));
    expect(await w.job()).toMatchObject({ here: 1_000, left: 0 });
    await w.addsUp();
  });

  it("is as ever when it is about no pieces", async () => {
    const w = await begin("off");
    const p = w.s[0]!;
    // Somebody measures one of which nobody knew the size.
    const none = { widthMm: undefined, lengthMm: undefined };
    await w.world.t.run((ctx) =>
      ctx.db.patch(p, { ...none, heightMm: undefined }),
    );
    const measured = written(
      await w.ask(handling.setSize, {
        ...{ buildingId: w.buildingId, palletIds: [p] },
        ...{ widthMm: 1_000, depthMm: 1_000, heightMm: 900 },
      }),
    );
    at(HOUR);
    const truck = await w.sent([p]);
    at(2 * HOUR);
    await comesBack(w, truck, p, false);
    expectWritten(await w.undo(measured));
    const now = await w.world.get(p);
    expect(now).toMatchObject({ quantity: 400, noJob: true });
    expect(now).not.toHaveProperty("heightMm");
    await papersFit(w);
  });
});

describe("Packing", () => {
  it.each([undefined, "DAMAGED"])(
    "stays when a part was gone, and is all here or missing now (%s)",
    async (back) => {
      const w = await begin();
      const jobId = await w.more("FO-77", { ordered: 500 });
      const packed = await w.done(packing.full, {
        ...{ jobId, buildingId: w.buildingId, pieces: 100 },
      });
      const p = (packed.palletIds as PalletId[])[0]!;
      const truck = await w.sent([p], { pieces: 60 });
      await w.arrived(await w.sendingOf(truck), [
        { palletId: p, arrived: 0, ...(back ? { back } : {}) },
      ]);
      expectWritten(await w.correct(p, 100));
      const was = await w.job(jobId);
      expectRefused(await w.undo(packed), "PARTLY_LEFT");
      expect(await w.job(jobId)).toEqual(was);
      await w.addsUp();
    },
  );

  it("stays when the pallet itself came back", async () => {
    const w = await begin();
    const jobId = await w.more("FO-77", { ordered: 500 });
    const packed = await w.done(packing.full, {
      ...{ jobId, buildingId: w.buildingId, pieces: 100 },
    });
    const p = (packed.palletIds as PalletId[])[0]!;
    const truck = await w.sent([p]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 0, back: "DAMAGED" },
    ]);
    expectWritten(await w.release([p]));
    expect(await w.undo(packed)).toMatchObject({
      value: { written: false },
    });
    expect(await w.job(jobId)).toMatchObject({ here: 100, left: 0 });
  });
});

describe("The trucks that wait", () => {
  it("still has the one of now after a hundred that did not leave", async () => {
    const w = await begin();
    const truck = await w.put([w.s[0]!]);
    for (let i = 0; i < 100; i++) {
      at(i * 1_000);
      await w.goes(truck);
      expectWritten(await w.back(truck));
    }
    expect(
      (await w.world.rows("stockDispatches")).filter(({ awaits }) => awaits),
    ).toEqual([]);
    at(HOUR);
    await w.goes(truck);
    expect(await w.onRoad()).toMatchObject({
      more: false,
      items: [{ id: (await w.sendingOf(truck))._id }],
    });
  }, 60_000);

  it("has the newest ones, and says there are more", async () => {
    const w = await begin();
    const first = await w.sent([w.s[0]!]);
    const { _id, _creationTime, ...row } = (await w.sendingsOf(first))[0]!;
    void [_id, _creationTime];
    await w.world.t.run(async (ctx) => {
      for (let i = 1; i <= 100; i++)
        await ctx.db.insert("stockDispatches", {
          ...{ ...row, sentAt: row.sentAt - i * 1_000 },
        });
    });
    // Nobody is asked any more, but for one customer.
    await w.rule({ arrive: "off" });
    // Nothing says when these should be there, so none of them is late.
    expect(await w.onRoad()).toEqual({ items: [], more: true, moreAt: null });
    expectWritten(await w.only(w.hana, { arrive: true }));
    at(HOUR);
    const [one, two] = [await w.sent([w.h[0]!]), await w.put([w.h[1]!])];
    at(2 * HOUR);
    await w.goes(two);
    const ids = (await w.onRoad()).items.map(({ id }) => id);
    expect(ids).toEqual(
      await Promise.all(
        [two, one].map(async (truck) => (await w.sendingOf(truck, w.hana))._id),
      ),
    );
  });
});

describe("Several reasons in one arrival", () => {
  const returned = async (w: World) =>
    Object.fromEntries(
      (await w.world.rows("stockDailyFlow"))
        .filter(({ kind }) => kind === "CUSTOMER_RETURN")
        .map(({ reason, pieces, pallets }) => [reason, [pallets, pieces]]),
    );

  it("count each pallet under its own, and Undo takes the same back", async () => {
    const w = await begin();
    const [p, q, r] = w.s;
    const truck = await w.sent(w.s);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: r!, arrived: 0, back: "TOO_MANY" },
      { palletId: p!, arrived: 0, back: "DAMAGED" },
      { palletId: q!, arrived: 390, back: "TOO_MANY" },
    ]);
    expect(await returned(w)).toEqual({
      DAMAGED: [1, 400],
      TOO_MANY: [2, 210],
    });
    const entry = (await w.world.rows("stockHistory")).at(-1)!;
    // In the order in which people choose them, each once.
    expect(entry.reason).toBe("DAMAGED,TOO_MANY");
    expect(entry.lines.map(({ reason, pieces }) => [reason, pieces])).toEqual(
      expect.arrayContaining([
        ["DAMAGED", 400],
        ["TOO_MANY", 210],
      ]),
    );
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await returned(w)).toEqual({ DAMAGED: [0, 0], TOO_MANY: [0, 0] });
  });

  it("are one line when all came back for the same reason", async () => {
    const w = await begin();
    const [p, , r] = w.s;
    const truck = await w.sent(w.s);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: r!, arrived: 0, back: "TOO_MANY" },
      { palletId: p!, arrived: 0, back: "TOO_MANY" },
    ]);
    const entry = (await w.world.rows("stockHistory")).at(-1)!;
    expect(entry.reason).toBe("TOO_MANY");
    expect(entry.lines).toMatchObject([{ pallets: 2, pieces: 600 }]);
    expect(entry.lines[0]).not.toHaveProperty("reason");
    expect(await returned(w)).toEqual({ TOO_MANY: [2, 600] });
  });
});

describe("Undoing a return", () => {
  it("never leaves a pallet with jobs of two customers", async () => {
    const w = await begin();
    const { pallet } = await w.share(300, 100);
    const truck = await w.sent([pallet]);
    await w.arrived(await w.sendingOf(truck));
    const back = written(
      await w.returning(await w.sendingOf(truck), [
        { palletId: pallet, pieces: 400 },
      ]),
    );
    const { rev } = await w.read<{ rev: number }>(jobs.get, {
      ...{ jobId: w.small, today: undefined },
    });
    const customerId = await w.customerOf(w.hana);
    expectWritten(
      await w.ask(jobs.change, { jobId: w.small, rev, customerId }),
    );
    await expect(w.undo(back)).rejects.toMatchObject({
      data: { code: "JOBS_DO_NOT_MATCH" },
    });
    expect(await w.world.get(pallet)).toMatchObject({ noJob: true });
  });
});

describe("Taking an arrival back after many returns", () => {
  const manyReturns = async (missing: number) => {
    const w = await begin();
    const p = w.s[0]!;
    const truck = await w.sent([p]);
    at(HOUR);
    await w.arrived(
      await w.sendingOf(truck),
      missing ? [{ palletId: p, arrived: 400 - missing }] : [],
    );
    const all: Values[] = [];
    for (let i = 0; i < 21; i++) {
      at(HOUR * 2 + i * 1_000);
      all.push(
        written(
          await w.returning(await w.sendingOf(truck), [
            { palletId: p, pieces: 1 },
          ]),
        ),
      );
    }
    return { w, truck, all };
  };

  it("says why it cannot be, and can be once they are undone", async () => {
    const { w, truck, all } = await manyReturns(50);
    const back = async () => w.unsaying(await w.sendingOf(truck));
    expectRefused(await back(), "ARRIVAL_CHANGED_SINCE");
    for (const one of all.reverse()) expectWritten(await w.undo(one));
    expectWritten(await back());
    expect(await w.job()).toMatchObject({ here: 600, left: 400 });
  }, 60_000);

  it("is as after one return when all of it had arrived", async () => {
    const { w, truck } = await manyReturns(0);
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    // They came back all the same, so that much did arrive.
    expectRefused(
      await w.saying(await w.sendingOf(truck), [
        { palletId: w.s[0]!, arrived: 20 },
      ]),
      "MORE_CAME_BACK",
    );
  }, 60_000);
});

describe("The rest of a pallet of which a part was not taken", () => {
  it("keeps its number when all of it comes back weeks later", async () => {
    const w = await begin();
    const p = w.s[0]!;
    const truck = await w.sent([p]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 300, back: "DAMAGED" },
    ]);
    const was = await w.job();
    at(20 * DAY);
    const back = written(
      await w.returning(await w.sendingOf(truck), [
        { palletId: p, pieces: 300 },
      ]),
    );
    expect(back.palletIds).toEqual([p]);
    expect(await w.world.get(p)).toMatchObject({ quantity: 300, noJob: true });
    expect(await w.job()).toEqual(was);
    expectWritten(await w.undo(back));
    expect(await w.world.get(p)).toMatchObject({
      ...{ quantity: 400, retirementKind: "SHIPPED" },
    });
    expect(await w.job()).toEqual(was);
    expectWritten(await w.unsaying(await w.sendingOf(truck)));
    expect(await w.job()).toMatchObject({ here: 600, left: 400 });
  });

  it("gets a new number when only some of it does", async () => {
    const w = await begin();
    const p = w.s[0]!;
    const truck = await w.sent([p]);
    await w.arrived(await w.sendingOf(truck), [
      { palletId: p, arrived: 300, back: "DAMAGED" },
    ]);
    at(DAY);
    for (const pieces of [100, 200]) {
      const back = written(
        await w.returning(await w.sendingOf(truck), [{ palletId: p, pieces }]),
      );
      expect(back.palletIds).not.toEqual([p]);
    }
  });
});
