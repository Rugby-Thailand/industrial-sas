/**
 * A pallet that jobs share, and that is not as somebody thought: a number is
 * too high, a job is gone from it, or all of a job comes off it again.
 */
import { v } from "convex/values";
import { describe, expect, it } from "vitest";

import { inventoryWriter } from "../../convex/lib/inventoryWriter";
import { mutationWithOrg } from "../../convex/lib/tenantFunctions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { MAX_JOBS } from "../../convex/model/stock/palletParts";
import { stockCommand } from "../../convex/stock/command";
import * as packing from "../../convex/stock/packing";
import { ofWarehouse, refused, writeArgs } from "../../convex/stock/shared";
import { expectRefused } from "@tests/fixtures/domain-results";
import { sharedWorld, written, type JobId } from "@tests/fixtures/shared-world";
import { expectWritten } from "@tests/fixtures/stock-world";
import type { PalletId, Values } from "@tests/fixtures/truck-world";

const OUT = { kind: "OUT", reason: "DAMAGED" };
const NEW = { kind: "NEW", heightMm: 500 };
const onto = (palletId: PalletId) => ({ kind: "PALLET", palletId });

type Shared = Awaited<ReturnType<typeof sharedWorld>>;
/** What was ordered of a job, now and first. */
const orderOf = async ({ world }: Shared, jobId: JobId) => {
  const { ordered, orderedFirst, status } = (await world.get(jobId))!;
  return { ordered, orderedFirst, status };
};

describe("A refusal", () => {
  it("keeps the order of a job when another one has too many", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, parts, ask } = at;
    const { pallet } = await share(200, 100);
    const jobs = async () => [await world.get(small), await world.get(large)];
    const before = await jobs();
    const recount = (one: number, two: number, last: object) =>
      ask(packing.change, {
        ...{ palletId: pallet, pieces: one + two, last },
        jobs: [
          { jobId: small, pieces: one },
          { jobId: large, pieces: two },
        ],
      });
    // The first is done with 180 pieces, and of the second one is too many.
    expectRefused(
      await recount(180, 1_001, { packed: 180, ordered: 300 }),
      "JOB_NEEDS_FEWER",
    );
    expect(await jobs()).toEqual(before);
    expect(await parts(pallet)).toEqual(["FO-11 #1 200", "FO-12 #1 100"]);
    // Somebody was told another number: that is no end either.
    expectRefused(
      await recount(180, 100, { packed: 200, ordered: 300 }),
      "CHANGED_MEANWHILE",
    );
    expect(await jobs()).toEqual(before);
    expectWritten(await recount(180, 1_000, { packed: 180, ordered: 300 }));
    expect(await orderOf(at, small)).toMatchObject({
      ...{ ordered: 180, orderedFirst: 300 },
    });
  });

  it("never keeps what a command wrote before it", async () => {
    const { world, small, ask } = await sharedWorld();
    // No command should do this, but one that does must not half succeed.
    const late = mutationWithOrg({
      args: { ...writeArgs, jobId: v.id("stockPackJobs") },
      returns: v.any(),
      permissionCode: CODE.stock.handleGoods,
      target: { table: "stockPackJobs", id: (args) => args.jobId },
      warehouseId: ofWarehouse,
      writer: inventoryWriter,
      handler: (ctx, args) =>
        stockCommand(
          ctx,
          args,
          "stock.packing.full",
          "stockPackJobs",
          async ({ tenantDb }) => {
            await tenantDb.patch("stockPackJobs", args.jobId, { ordered: 1 });
            return refused("JOB_NEEDS_FEWER", { job: "FO-11", pieces: 5 }, "a");
          },
        ),
    });
    await expect(ask(late, { jobId: small })).rejects.toMatchObject({
      data: {
        ...{ code: "JOB_NEEDS_FEWER", field: "a" },
        values: { job: "FO-11", pieces: 5 },
      },
    });
    expect(await world.get(small)).toMatchObject({ ordered: 300 });
  });
});

describe("A part of a job that somebody names", () => {
  it("is of that job, or it stays: on a truck", async () => {
    const at = await sharedWorld();
    const { world, large, share, put, putting, goes, parts } = at;
    const { pallet } = await share(100, 100);
    await goes(await put([pallet], { pieces: 100, jobId: large }));
    // Another phone still shows both. A part, and as much as is on it.
    for (const pieces of [50, 100])
      expect(await putting([pallet], { pieces, jobId: large })).toMatchObject({
        value: {
          written: false,
          error: {
            code: "NOTHING_LEFT_OF_JOB",
            values: { job: "FO-12", now: "FO-11 100" },
          },
        },
      });
    expect(
      (await world.rows("stockShipmentPallets")).filter((row) => row.active),
    ).toEqual([]);
    expect(await parts(pallet)).toEqual(["FO-11 #1 100", "FO-12 #1 0"]);
    // Who names none takes what is there.
    await goes(await put([pallet], { pieces: 40 }));
    expect(await parts(pallet)).toEqual(["FO-11 #1 60", "FO-12 #1 0"]);
  });

  it("is of that job, or it stays: on the map", async () => {
    const { large, small, siam, share, store, take, parts, s } =
      await sharedWorld();
    const { pallet } = await share(300, 100);
    await store([pallet]);
    // All that is on it is not only of this job.
    expectRefused(
      await take(pallet, 400, OUT, { jobId: small }),
      "NOT_ENOUGH_OF_JOB",
    );
    expectWritten(await take(pallet, 100, NEW, { jobId: large }));
    for (const to of [OUT, NEW, onto(s[2]!)])
      for (const pieces of [100, 300])
        expectRefused(
          await take(pallet, pieces, to, { jobId: large }),
          "NOTHING_LEFT_OF_JOB",
        );
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 0"]);
    // Nor of a job that never was on it.
    expectRefused(
      await take(pallet, 10, OUT, { jobId: siam }),
      "NOTHING_LEFT_OF_JOB",
    );
    expectWritten(await take(pallet, 300, OUT, { jobId: small }));
  });
});

describe("A job that was done with fewer", () => {
  const done = { last: { packed: 200, ordered: 300 } };

  it.each([
    ["at the bay", {}],
    ["when that is said to be its end", { last: { packed: 0, ordered: 200 } }],
  ])("asks for all of it again once it comes off: %s", async (_, more) => {
    const at = await sharedWorld();
    const { small, large, share, undo, ask } = at;
    const { pallet } = await share(200, 100, done);
    const short = await orderOf(at, small);
    expect(short).toMatchObject({ ordered: 200, orderedFirst: 300 });
    const off = written(
      await ask(packing.change, {
        ...{ palletId: pallet, pieces: 100, ...more },
        jobs: [
          { jobId: small, pieces: 0 },
          { jobId: large, pieces: 100 },
        ],
      }),
    );
    expect(await orderOf(at, small)).toEqual({
      ...{ ordered: 300, orderedFirst: undefined, status: "OPEN" },
    });
    expectWritten(await undo(off));
    expect(await orderOf(at, small)).toEqual(short);
    expect(await at.sums(small)).toMatchObject({ here: 200 });
  });

  it("asks for all of it again when a machine finds nothing of it", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, undo, ask } = at;
    const { pallet } = await share(200, 100, { ...done, next: "CUT" });
    const off = written(
      await ask(packing.machineDone, {
        ...{ palletId: pallet, next: "READY", pieces: 100 },
        rev: (await world.get(pallet))!.updatedAt,
        jobs: [
          { jobId: small, pieces: 0 },
          { jobId: large, pieces: 100 },
        ],
      }),
    );
    expect(await orderOf(at, small)).toMatchObject({ ordered: 300 });
    expectWritten(await undo(off));
    expect(await orderOf(at, small)).toMatchObject({
      ...{ ordered: 200, orderedFirst: 300 },
    });
  });

  it("stays done with its other pallets when somebody says so", async () => {
    const at = await sharedWorld();
    const { small, large, full, share, ask } = at;
    expectWritten(await full(small, 50));
    const { pallet } = await share(150, 100, {
      last: { packed: 200, ordered: 300 },
    });
    expectWritten(
      await ask(packing.change, {
        ...{ palletId: pallet, pieces: 100 },
        jobs: [
          { jobId: small, pieces: 0 },
          { jobId: large, pieces: 100 },
        ],
        last: { packed: 50, ordered: 200 },
      }),
    );
    expect(await orderOf(at, small)).toMatchObject({
      ...{ ordered: 50, orderedFirst: 300 },
    });
  });

  it("is over when all of it left before, and none is on this pallet", async () => {
    const at = await sharedWorld();
    const { world, small, large, share, recount, put, goes, undo } = at;
    const { ask, addsUp } = at;
    const first = await share(100, 100);
    await goes(await put([first.pallet]));
    // Counted as 50 of it, but it was all of the other job.
    const { pallet } = await share(50, 100);
    expectWritten(await recount(pallet, 0, 150));
    expect(await orderOf(at, small)).toMatchObject({ status: "OPEN" });
    const over = written(
      await ask(packing.change, {
        ...{ palletId: pallet, pieces: 140 },
        jobs: [
          { jobId: small, pieces: 0 },
          { jobId: large, pieces: 140 },
        ],
        last: { packed: 100, ordered: 300 },
      }),
    );
    expect(await world.get(small)).toMatchObject({
      ...{ ordered: 100, orderedFirst: 300 },
      ...{ status: "CLOSED", closedBecause: "ALL_LEFT" },
    });
    await addsUp();
    expectWritten(await undo(over));
    expect(await orderOf(at, small)).toEqual({
      ...{ ordered: 300, orderedFirst: undefined, status: "OPEN" },
    });
    await addsUp();
  });

  it("keeps what the office ordered since", async () => {
    const at = await sharedWorld();
    const { world, small, share, recount } = at;
    const { pallet } = await share(200, 100, done);
    await world.t.run((ctx) => ctx.db.patch(small, { ordered: 250 }));
    expectWritten(await recount(pallet, 0, 100));
    expect(await orderOf(at, small)).toMatchObject({ ordered: 250 });
  });
});

describe("What is said of the jobs on a pallet", () => {
  it("is never more than one of several still needs", async () => {
    const { small, large, full, share, ask, parts } = await sharedWorld();
    // `over` is what one job alone may have too many.
    expectRefused(
      await full(small, 310, {
        ...{ over: 10, also: [{ jobId: large, pieces: 100 }] },
      }),
      "JOB_NEEDS_FEWER",
    );
    const { pallet } = await share();
    for (const [one, two] of [
      [310, 100],
      [300, 1_010],
    ] as const)
      expectRefused(
        await ask(packing.change, {
          ...{ palletId: pallet, pieces: one + two, over: 10 },
          jobs: [
            { jobId: small, pieces: one },
            { jobId: large, pieces: two },
          ],
        }),
        "JOB_NEEDS_FEWER",
      );
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
  });

  it("names every job once", async () => {
    const { small, large, share, ask, parts } = await sharedWorld();
    const { pallet } = await share();
    expectRefused(
      await ask(packing.change, {
        ...{ palletId: pallet, pieces: 150 },
        jobs: [
          { jobId: small, pieces: 50 },
          { jobId: large, pieces: 100 },
          { jobId: large, pieces: 7 },
        ],
      }),
      "PIECES_INVALID",
    );
    expect(await parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
  });
});

it("counts only jobs that have pieces on it, whichever pallet comes to the other", async () => {
  const at = await sharedWorld();
  const { world, small, more, full, store, take, goes, put, parts } = at;
  const others = [
    await more("FO-13"),
    await more("FO-14"),
    await more("FO-15"),
  ];
  const last = await more("FO-16");
  const only = (answer: unknown) =>
    ((written(answer) as Values).palletIds as PalletId[])[0]!;
  const four = only(
    await full(small, 50, {
      also: others.map((jobId) => ({ jobId, pieces: 50 })),
    }),
  );
  const next = only(await full(last, 50));
  await store([four, next]);
  expect((await world.get(four))!.jobs).toHaveLength(MAX_JOBS);
  // A fifth one is too many, either way.
  expectRefused(await take(next, 50, onto(four)), "TOO_MANY_JOBS");
  expectRefused(await take(four, 200, onto(next)), "TOO_MANY_JOBS");
  for (const jobId of [small, ...others.slice(0, 2)])
    await goes(await put([four], { pieces: 50, jobId }));
  const merged = written(await take(next, 50, onto(four)));
  expect(await parts(four)).toEqual([
    ...["FO-11 #1 0", "FO-13 #1 0", "FO-14 #1 0", "FO-15 #1 50"],
    "FO-16 #2 50",
  ]);
  expectWritten(await at.undo(merged));
  expectWritten(await take(four, 50, onto(next)));
  expect(await parts(next)).toEqual(["FO-16 #1 50", "FO-15 #2 50"]);
});
