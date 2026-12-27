/** Several jobs of one customer on one pallet, from the bay to the truck. */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { packedOf } from "../../convex/model/stock/packJobs";
import * as handling from "../../convex/stock/handling";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import * as packing from "../../convex/stock/packing";
import * as shipments from "../../convex/stock/shipments";
import * as storing from "../../convex/stock/storing";
import { expectRefused } from "@tests/fixtures/domain-results";
import { expectAllowed, expectWritten } from "@tests/fixtures/stock-world";
import {
  day,
  truckWorld,
  type PalletId,
  type Values,
} from "@tests/fixtures/truck-world";

type JobId = Id<"stockPackJobs">;

/**
 * Two more jobs of Siam: 300 are left of FO-11, which leaves later, and
 * FO-12 is large and leaves today.
 */
async function sharedWorld() {
  const at = await truckWorld();
  const { world, ask, done, newJob, siam, buildingId, read } = at;
  const { customerId } = (await world.get(siam))!;
  const more = (number: string, fields: object = {}) =>
    newJob(number, "Siam", { customerId, ...fields });
  const small = await more("FO-11", { ordered: 300, deliveryOn: day(2) });
  const large = await more("FO-12", { ordered: 1_000 });
  const full = (jobId: JobId, pieces: number, args: object = {}) =>
    ask(packing.full, { jobId, buildingId, pieces, ...args });
  /** 300 of FO-11 with 100 of FO-12, unless other numbers are given. */
  const share = async (one = 300, two = 100, args: object = {}) => {
    const answer = await done(packing.full, {
      ...{ jobId: small, buildingId, pieces: one },
      ...{ also: [{ jobId: large, pieces: two }], ...args },
    });
    return { answer, pallet: (answer.palletIds as PalletId[])[0]! };
  };
  /** The pieces of each job on it, by its number: "FO-11 #1 300". */
  const parts = async (palletId: PalletId) => {
    const lines = (await world.rows("stockPalletLines")).filter(
      (line) => line.palletId === palletId,
    );
    return Promise.all(
      lines.map(async ({ jobId, no, pieces }) => {
        const { number } = (await world.get(jobId))!;
        return `${number} #${no} ${pieces}`;
      }),
    );
  };
  /** Every pallet and every job is the sum of its lines. */
  const addsUp = async () => {
    const lines = await world.rows("stockPalletLines");
    const sum = (
      some: typeof lines,
      of: (line: Doc<"stockPalletLines">) => number,
    ) => some.reduce((total, line) => total + of(line), 0);
    for (const pallet of await world.rows("finishedGoodsPallets")) {
      const own = lines.filter(({ palletId }) => palletId === pallet._id);
      if (!own.length) continue;
      const there = pallet.retiredAt === undefined;
      expect(sum(own, ({ pieces }) => pieces)).toBe(
        there ? pallet.quantity : 0,
      );
      for (const line of own) expect(line.here).toBe(line.pieces > 0);
    }
    for (const job of await world.rows("stockPackJobs")) {
      const own = lines.filter(({ jobId }) => jobId === job._id);
      expect([job.here, job.left, job.palletsHere, job.palletsLeft]).toEqual([
        sum(own, ({ pieces }) => pieces),
        sum(own, ({ left }) => left),
        own.filter(({ here }) => here).length,
        own.filter(({ left }) => left > 0).length,
      ]);
      expect(job.closedBecause === "ALL_LEFT").toBe(
        job.left >= job.ordered && job.here === 0,
      );
    }
  };
  const sticker = async (palletId: PalletId) =>
    (
      await read<{ pallets: Values[]; undo: { ids: string[] } | null }>(
        packing.stickers,
        { palletIds: [palletId], today: undefined },
      )
    ).pallets[0]!;
  const recount = (palletId: PalletId, one: number, two: number) =>
    ask(packing.change, {
      palletId,
      pieces: one + two,
      jobs: [
        { jobId: small, pieces: one },
        { jobId: large, pieces: two },
      ],
    });
  const take = (palletId: PalletId, pieces: number, to: object, args = {}) =>
    ask(handling.takePieces, { buildingId, palletId, pieces, to, ...args });
  const correct = (palletId: PalletId, pieces: number) =>
    ask(handling.correct, {
      ...{ buildingId, palletId, pieces, reason: "TYPED_WRONG" },
    });
  return {
    ...at,
    ...{ customerId, more, small, large, full, share, parts, addsUp },
    ...{ sticker, recount, take, correct },
  };
}

const written = (answer: unknown) => {
  expectWritten(answer);
  return expectAllowed(answer) as Values;
};

describe("Full with another job", () => {
  it("is one pallet with one number, and a line of each job", async () => {
    const { world, small, large, share, parts, sums, sticker, addsUp } =
      await sharedWorld();
    const { pallet } = await share();
    expect(await world.get(pallet)).toMatchObject({
      quantity: 400,
      jobs: [
        { jobId: small, pieces: 300 },
        { jobId: large, pieces: 100 },
      ],
    });
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    expect(await sums(small)).toMatchObject({ here: 300, left: 0 });
    expect(await sums(large)).toMatchObject({ here: 100, left: 0 });
    await addsUp();
    // The sticker names the job that was packed, and the first of the days.
    expect(await sticker(pallet)).toMatchObject({
      pieces: 400,
      job: { number: "FO-11", no: 1, deliveryOn: day() },
      shares: [
        { number: "FO-11", no: 1, pieces: 300, toMake: 0 },
        { number: "FO-12", no: 1, pieces: 100, toMake: 900 },
      ],
    });
  });

  it("only offers jobs that fit, and only with the last pallet", async () => {
    const { small, large, more, hana, read, products, share } =
      await sharedWorld();
    await more("FO-13", { productId: products.label });
    await more("FO-14", { status: "CLOSED", closedBecause: "CANCELLED" });
    const offered = async (jobId: JobId) =>
      (
        await read<{ matches: Values[] }>(packing.bay, {
          jobId,
          today: undefined,
        })
      ).matches;
    expect(await offered(small)).toEqual([
      { id: large, number: "FO-12", deliveryOn: day(), toMake: 1_000 },
    ]);
    // This one still fills whole pallets, and the other customer has nobody.
    expect(await offered(large)).toEqual([]);
    expect(await offered(hana)).toEqual([]);
    await share();
    expect(await offered(small)).toEqual([]);
  });

  it("refuses what does not belong together, before a number is used", async () => {
    const { world, small, large, more, newJob, full, products } =
      await sharedWorld();
    const stranger = await newJob("FO-20", "Kaona");
    const other = await more("FO-21", { productId: products.label });
    const closed = await more("FO-22", {
      ...{ status: "CLOSED", closedBecause: "CANCELLED" },
    });
    const few = await more("FO-23", { ordered: 50 });
    const rest = [
      await more("FO-24"),
      await more("FO-25"),
      await more("FO-26"),
      await more("FO-27"),
    ];
    const before = (await world.rows("finishedGoodsPallets")).length;
    const and = (...ids: readonly JobId[]) => ({
      also: ids.map((jobId) => ({ jobId, pieces: 20 })),
    });
    for (const [also, code] of [
      [and(stranger), "JOBS_DO_NOT_MATCH"],
      [and(other), "JOBS_DO_NOT_MATCH"],
      [and(small), "JOBS_DO_NOT_MATCH"],
      [and(large, large), "JOBS_DO_NOT_MATCH"],
      [and(closed), "JOB_CLOSED"],
      [and(...rest), "TOO_MANY_JOBS"],
      [{ also: [{ jobId: few, pieces: 51 }] }, "JOB_NEEDS_FEWER"],
      [{ also: [{ jobId: few, pieces: 0 }] }, "PIECES_INVALID"],
    ] as const)
      expectRefused(await full(small, 200, also), code);
    expect(await world.rows("finishedGoodsPallets")).toHaveLength(before);
    expectWritten(await full(small, 200, and(...rest.slice(1))));
  });

  it("is taken back as one, and keeps no number of a job", async () => {
    const { small, large, share, undo, sums, addsUp, parts } =
      await sharedWorld();
    const { answer } = await share();
    expectWritten(await undo(answer));
    expect(await sums(small)).toMatchObject({ here: 0, left: 0 });
    expect(await sums(large)).toMatchObject({ here: 0, left: 0 });
    await addsUp();
    const { pallet } = await share();
    expect(await parts(pallet)).toEqual(["FO-11 #2 300", "FO-12 #2 100"]);
  });

  it("can end the job that is packed, not the other one", async () => {
    const { world, small, large, share, undo, recount, read } =
      await sharedWorld();
    const last = { packed: 250, ordered: 300 };
    const { pallet } = await share(250, 100, { last });
    expect(await world.get(small)).toMatchObject({ ordered: 250, here: 250 });
    expect(await world.get(large)).toMatchObject({ ordered: 1_000 });
    const page = await read<{ undo: { ids: string[]; endedJob: string } }>(
      packing.stickers,
      { palletIds: [pallet], today: undefined },
    );
    expect(page.undo.endedJob).toBe(small);
    // More of the other one says nothing about it.
    const changed = written(await recount(pallet, 250, 150));
    expect(await world.get(small)).toMatchObject({ ordered: 250 });
    expectWritten(await undo(changed));
    expectWritten(await undo({ historyId: page.undo.ids[0] }));
    expect(await world.get(small)).toMatchObject({ ordered: 300, here: 0 });
  });
});

describe("Not full, on a pallet that jobs share", () => {
  it("is said for each job", async () => {
    const { ask, share, recount, parts, sums, small, large, addsUp, undo } =
      await sharedWorld();
    const { pallet } = await share();
    const change = (pieces: number, more: object = {}) =>
      ask(packing.change, { palletId: pallet, pieces, ...more });
    expectRefused(await change(380), "SAY_WHICH_JOB");
    // What is said has to add up, and be of its jobs.
    expectRefused(
      await change(380, { jobs: [{ jobId: small, pieces: 300 }] }),
      "PIECES_INVALID",
    );
    expectRefused(await recount(pallet, 301, 100), "JOB_NEEDS_FEWER");
    expectRefused(await recount(pallet, 300, 100), "NOTHING_CHANGED");
    const changed = written(await recount(pallet, 280, 140));
    expect(await parts(pallet)).toEqual(["FO-11 #1 280", "FO-12 #1 140"]);
    await addsUp();
    expectWritten(await undo(changed));
    expect(await sums(small)).toMatchObject({ here: 300 });
    expect(await sums(large)).toMatchObject({ here: 100 });
    await addsUp();
  });

  it("can take one job off it, and then it is a pallet like any other", async () => {
    const { ask, share, recount, sticker, sums, small, large, addsUp } =
      await sharedWorld();
    const { pallet } = await share();
    expectWritten(await recount(pallet, 0, 100));
    expect(await sticker(pallet)).toMatchObject({
      pieces: 100,
      job: { number: "FO-12", no: 1 },
      shares: [],
    });
    expect(await sums(small)).toMatchObject({ here: 0 });
    expectWritten(await ask(packing.change, { palletId: pallet, pieces: 400 }));
    expect(await sums(large)).toMatchObject({ here: 400 });
    await addsUp();
  });
});

describe("A shared pallet before it is stored", () => {
  it("is counted job by job, then stored with that number", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, read, ask, parts, addsUp } = at;
    const { pallet } = await share();
    const answer = await read<{ pallet: { shares: Values[] } }>(
      storing.spotFor,
      { palletId: pallet, today: undefined },
    );
    expect(answer.pallet.shares).toMatchObject([
      { id: small, number: "FO-11", pieces: 300, toMake: 0 },
      { id: large, number: "FO-12", pieces: 100, toMake: 900 },
    ]);
    const put = (counted: number) =>
      ask(handling.putAway, {
        ...{ buildingId: at.buildingId, palletIds: [pallet], counted },
        ...{ locationId: world.places.A01.id, how: "PLACE" },
      });
    expectWritten(await at.recount(pallet, 300, 80));
    expectRefused(await put(400), "CHANGED_MEANWHILE");
    expectWritten(await put(380));
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 80"]);
    await addsUp();
  });
});

describe("A shared pallet on a truck", () => {
  it("closes the job that is complete, and leaves the other with the rest", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, put, goes, back, sums } = at;
    const { pallet } = await share();
    const truck = await put([pallet]);
    await goes(truck);
    expect(await sums(small)).toEqual({ here: 0, left: 300, status: "CLOSED" });
    expect(await sums(large)).toEqual({ here: 0, left: 100, status: "OPEN" });
    expect((await world.get(small))!.closedBecause).toBe("ALL_LEFT");
    await at.addsUp();
    // The note of the truck says whose pieces they were.
    const [sent] = await world.rows("stockDispatches");
    expect(sent!.pallets).toMatchObject([
      {
        palletId: pallet,
        pieces: 400,
        jobs: [
          { jobId: small, pieces: 300 },
          { jobId: large, pieces: 100 },
        ],
      },
    ]);
    // It has not left after all: both have their pieces again.
    expectWritten(await back(truck));
    expect(await sums(small)).toEqual({ here: 300, left: 0, status: "OPEN" });
    expect(await sums(large)).toEqual({ here: 100, left: 0, status: "OPEN" });
    expect(await at.parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    await at.addsUp();
  });

  it("is listed once, under the day of the job that leaves first", async () => {
    const { share, screen, small, large } = await sharedWorld();
    const { pallet } = await share();
    const { rows } = await screen();
    const found = rows.filter(({ pallets }) =>
      pallets.some(({ id }) => id === pallet),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ customer: { name: "Siam" }, day: day() });
    expect(found[0]!.pallets.filter(({ id }) => id === pallet)).toMatchObject([
      {
        ...{ no: 1, pieces: 400, onPallet: 400, jobId: null },
        shares: [
          { id: small, pieces: 300 },
          { id: large, pieces: 100 },
        ],
      },
    ]);
  });

  it("lets a part go once somebody says of which job", async () => {
    const at = await sharedWorld();
    const { small, large, share, putting, put, goes, back, sums, parts } = at;
    const { pallet } = await share();
    expectRefused(await putting([pallet], { pieces: 100 }), "SAY_WHICH_JOB");
    expectRefused(
      await putting([pallet], { pieces: 150, jobId: large }),
      "NOT_ENOUGH_OF_JOB",
    );
    const truck = await put([pallet], { pieces: 100, jobId: large });
    const { rows } = await at.screen(truck);
    expect(rows.flatMap(({ pallets }) => pallets)).toContainEqual(
      expect.objectContaining({
        ...{ id: pallet, state: "on", pieces: 100, jobId: large },
      }),
    );
    await goes(truck);
    expect(await sums(large)).toMatchObject({ here: 0, left: 100 });
    expect(await sums(small)).toMatchObject({ here: 300, left: 0 });
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 0"]);
    await at.addsUp();
    // What stays is of one job, so nobody is asked about it any more.
    const second = await put([pallet], { pieces: 50 });
    await goes(second);
    expect(await sums(small)).toMatchObject({ here: 250, left: 50 });
    expectWritten(await back(second));
    // It is on that truck again, and has to come off before the first one.
    await at.done(loads.takeOff, { shipmentId: second, palletIds: [pallet] });
    expectWritten(await back(truck));
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    await at.addsUp();
  });

  it("keeps as many pieces of a job as the truck takes of it", async () => {
    const at = await sharedWorld();
    const { small, large, share, put, putting, correct, undo, parts } = at;
    const { pallet } = await share(300, 40);
    // Of the one that leaves last, so FO-11 has 300, then 260, then 300.
    expectWritten(await correct(pallet, 300));
    expect(await parts(pallet)).toEqual(["FO-11 #1 260", "FO-12 #1 40"]);
    const truck = await put([pallet]);
    const more = written(await correct(pallet, 340));
    await put([pallet], { shipmentId: truck, pieces: 280, jobId: small });
    expectRefused(await undo(more), "CHANGED_SINCE");
    // There are 300 on it then, but not 280 of this job.
    expectRefused(await correct(pallet, 300), "PALLET_BOOKED");
    expectRefused(
      await putting([pallet], {
        ...{ shipmentId: truck, pieces: 50, jobId: large },
      }),
      "NOT_ENOUGH_OF_JOB",
    );
    await put([pallet], { shipmentId: truck, pieces: 260, jobId: small });
    expectWritten(await undo(more));
    expect(await parts(pallet)).toEqual(["FO-11 #1 260", "FO-12 #1 40"]);
    await at.goes(truck);
    await at.addsUp();
  });

  it("goes whole on a truck with a plan", async () => {
    const { ask, share, buildingId, products, store } = await sharedWorld();
    const { pallet } = await share();
    await store([pallet]);
    const plan = (quantity: number) =>
      ask(shipments.save, {
        ...{ buildingId, leavesOn: day(1), byHand: [], acceptShort: true },
        lines: [{ productId: products.film, unit: "PIECES", quantity }],
        to: { kind: "CUSTOMER", name: "Siam" },
      });
    expectRefused(await plan(150), "SHARED_PALLET_GOES_WHOLE");
    expectWritten(await plan(400));
  });
});

describe("A shared pallet on the map", () => {
  it("is split job by job, and put together again", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, store, take, parts, undo } = at;
    const { pallet } = await share();
    await store([pallet]);
    const onto = { kind: "NEW", heightMm: 500 };
    expectRefused(await take(pallet, 60, onto), "SAY_WHICH_JOB");
    expectRefused(
      await take(pallet, 101, onto, { jobId: large }),
      "NOT_ENOUGH_OF_JOB",
    );
    const split = written(await take(pallet, 60, onto, { jobId: large }));
    const next = (await world.rows("finishedGoodsPallets")).at(-1)!._id;
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 40"]);
    expect(await parts(next)).toEqual(["FO-12 #2 60"]);
    await at.addsUp();
    expectWritten(await undo(split));
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    await at.addsUp();

    // All of another pallet goes onto it, so that one is gone.
    const { palletIds } = await at.done(packing.full, {
      ...{ jobId: large, buildingId: at.buildingId, pieces: 200 },
    });
    const second = (palletIds as PalletId[])[0]!;
    await store([second]);
    const merged = written(
      await take(second, 200, { kind: "PALLET", palletId: pallet }),
    );
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 300"]);
    expect(await world.get(second)).toMatchObject({
      retirementKind: "REPACKED",
    });
    await at.addsUp();
    expectWritten(await undo(merged));
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    expect((await world.get(small))!.here).toBe(300);
    await at.addsUp();
  });

  it("is made when a pallet of one job is put on one of another", async () => {
    const at = await sharedWorld();
    const { world, s, h, small, done, buildingId, store, take, parts } = at;
    const { palletIds } = await done(packing.full, {
      ...{ jobId: small, buildingId, pieces: 300 },
    });
    const [pallet] = palletIds as PalletId[];
    await store([pallet!, s[2]!, h[1]!]);
    const onto = (palletId: PalletId) => ({ kind: "PALLET", palletId });
    // Hana's pieces do not come onto a pallet for Siam.
    expectRefused(await take(h[1]!, 10, onto(pallet!)), "JOBS_DO_NOT_MATCH");
    expectWritten(await take(s[2]!, 200, onto(pallet!)));
    expect(await parts(pallet!)).toEqual(["FO-11 #1 300", "FO-1 #4 200"]);
    expect(await world.get(pallet!)).toMatchObject({ quantity: 500 });
    await at.addsUp();
  });

  it("is corrected as a whole: the job that leaves last has the difference", async () => {
    const { share, correct, parts, undo, addsUp } = await sharedWorld();
    const { pallet } = await share();
    const fewer = written(await correct(pallet, 90));
    // None of FO-11 is left of it, and then ten of FO-12 are missing.
    expect(await parts(pallet)).toEqual(["FO-11 #1 0", "FO-12 #1 90"]);
    await addsUp();
    expectWritten(await undo(fewer));
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
    expectWritten(await correct(pallet, 410));
    expect(await parts(pallet)).toEqual(["FO-11 #1 310", "FO-12 #1 100"]);
    await addsUp();
  });

  it("loses pieces of the job that somebody names", async () => {
    const { world, small, large, share, take, addsUp } = await sharedWorld();
    const { pallet } = await share();
    const out = { kind: "OUT", reason: "DAMAGED" };
    expectRefused(await take(pallet, 5, out), "SAY_WHICH_JOB");
    expectWritten(await take(pallet, 5, out, { jobId: small }));
    expect(packedOf((await world.get(small))!)).toBe(295);
    // All of it needs no answer.
    expectWritten(await take(pallet, 395, out));
    expect(packedOf((await world.get(large))!)).toBe(0);
    await addsUp();
  });
});

it("keeps the customer of a job that shares a pallet", async () => {
  const { world, ask, share, small, hana } = await sharedWorld();
  await share();
  const { customerId } = (await world.get(hana))!;
  const { updatedAt, number, ordered, perPallet, deliveryOn, productId } =
    (await world.get(small))!;
  const change = (fields: object) =>
    ask(jobs.change, {
      ...{ jobId: small, rev: updatedAt, number, ordered, perPallet },
      ...{ deliveryOn, productId, ...fields },
    });
  expectRefused(await change({ customerId }), "JOB_SHARES_A_PALLET");
});
