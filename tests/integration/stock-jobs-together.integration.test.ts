/** Jobs that share pallets were typed with the wrong customer. */
import { describe, expect, it } from "vitest";

import { MAX_TOGETHER } from "../../convex/stock/jobsTogether";
import * as jobs from "../../convex/stock/jobs";
import * as loads from "../../convex/stock/loads";
import { expectRefused } from "@tests/fixtures/domain-results";
import { sharedWorld, written, type JobId } from "@tests/fixtures/shared-world";
import { expectWritten } from "@tests/fixtures/stock-world";
import type { PalletId, Values } from "@tests/fixtures/truck-world";

const NEW = { kind: "NEW", heightMm: 500 };

async function wrongCustomer() {
  const at = await sharedWorld();
  const { world, ask, hana, small, large, full } = at;
  /** The customer it should have been. */
  const { customerId: right } = (await world.get(hana))!;
  const customers = (...jobIds: JobId[]) =>
    Promise.all(
      jobIds.map(async (id) => {
        const { customerId } = (await world.get(id))!;
        return customerId === right ? "right" : "wrong";
      }),
    );
  const change = async (jobId: JobId, more: object = {}) =>
    ask(jobs.change, {
      ...{ jobId, rev: (await world.get(jobId))!.updatedAt },
      ...{ customerId: right, ...more },
    });
  /** What the office is asked, and the jobs that go along. */
  const asked = (answer: unknown) => {
    expectRefused(answer, "JOB_SHARES_A_PALLET");
    const { error } = (answer as { value: { error: { values: Values } } })
      .value;
    const { number, others, jobs: count, together } = error.values;
    return {
      ...{ number, others, count },
      together: String(together).split(" "),
    };
  };
  const packed = async (jobId: JobId, pieces: number, also: JobId[]) =>
    (
      written(
        await full(jobId, pieces, {
          also: also.map((other) => ({ jobId: other, pieces: 10 })),
        }),
      ).palletIds as PalletId[]
    )[0]!;
  return { ...at, right, customers, change, asked, packed, small, large };
}

it("asks about the job on the same pallet, and then changes both with one undo", async () => {
  const at = await wrongCustomer();
  const { world, small, large, customerId, share, change, asked } = at;
  await share();
  const question = asked(await change(small));
  expect(question).toEqual({
    ...{ number: "FO-11", others: "FO-12", count: 2, together: [large] },
  });
  expect(await at.customers(small, large)).toEqual(["wrong", "wrong"]);
  const { together } = question;
  const { rev } = written(await change(small, { together, ordered: 350 }));
  expect(await at.customers(small, large)).toEqual(["right", "right"]);
  // Only its customer is new, and a page that shows the old one is told so.
  expect(await world.get(large)).toMatchObject({ ordered: 1_000 });
  expect((await world.get(large))!.updatedAt).toBeGreaterThan(1);

  const undo = { rev, customerId, ordered: 300, together };
  expectWritten(await change(small, undo));
  expect(await at.customers(small, large)).toEqual(["wrong", "wrong"]);
  expect(await world.get(small)).toMatchObject({ ordered: 300 });
  expectRefused(await change(small, undo), "CHANGED_MEANWHILE");
});

it("takes every job along that hangs on it by a pallet", async () => {
  const at = await wrongCustomer();
  const { small, large, more, packed, change, asked } = at;
  const third = await more("FO-13");
  const apart = await more("FO-14");
  await packed(small, 100, [large]);
  await packed(large, 100, [third]);
  await packed(third, 100, []);
  await packed(apart, 100, []);
  const { others, count, together } = asked(await change(third));
  expect([others, count]).toEqual(["FO-12, FO-11", 3]);
  // Another one came onto a pallet while the office was reading.
  await packed(small, 100, [apart]);
  const again = asked(await change(third, { together }));
  expect(again.others).toBe("FO-12, FO-11, FO-14");
  const all = [small, large, third, apart];
  expect(new Set(await at.customers(...all))).toEqual(new Set(["wrong"]));
  expectWritten(await change(third, { together: again.together }));
  expect(new Set(await at.customers(...all))).toEqual(new Set(["right"]));
});

describe("A job that has nothing on the pallet any more", () => {
  it("goes to another customer alone, and does not come back to it", async () => {
    const at = await wrongCustomer();
    const { small, large, share, store, take, change, undo } = at;
    const { pallet } = await share();
    await store([pallet]);
    const split = written(await take(pallet, 100, NEW, { jobId: large }));
    expectWritten(await change(large));
    expect(await at.customers(small, large)).toEqual(["wrong", "right"]);
    // Two customers on one pallet: not by undoing it, and not by saying so.
    await expect(undo(split)).rejects.toMatchObject({
      data: { code: "JOBS_DO_NOT_MATCH" },
    });
    expect(await at.parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 0"]);
    expectWritten(await change(small));
    expectWritten(await undo(split));
    expect(await at.parts(pallet)).toEqual(["FO-11 #1 300", "FO-12 #1 100"]);
  });

  it("is not counted back onto it at the bay", async () => {
    const at = await wrongCustomer();
    const { small, large, share, recount, change } = at;
    const { pallet } = await share();
    expectWritten(await recount(pallet, 0, 100));
    expectWritten(await change(small));
    expectRefused(await recount(pallet, 50, 100), "JOBS_DO_NOT_MATCH");
    expect(await at.customers(small, large)).toEqual(["right", "wrong"]);
  });

  it("has no say in whom the pallet leaves for", async () => {
    const at = await wrongCustomer();
    const { world, small, customerId, share, recount, change } = at;
    const { pallet } = await share();
    expectWritten(await recount(pallet, 0, 100));
    // It was the first job on it, and is for somebody else now.
    expectWritten(await change(small));
    await at.goes(await at.put([pallet]));
    const notes = await world.rows("stockDispatches");
    expect(notes.map(({ to }) => to)).toMatchObject([{ customerId }]);
  });

  it("goes back with the others when they are undone", async () => {
    const at = await wrongCustomer();
    const { small, large, customerId, share, recount, change } = at;
    const { pallet } = await share();
    const together = [large];
    const { rev } = written(await change(small, { together }));
    expectWritten(await recount(pallet, 300, 0));
    expectWritten(await change(small, { rev, customerId, together }));
    expect(await at.customers(small, large)).toEqual(["wrong", "wrong"]);
  });
});

it("does not undo what somebody else changed since", async () => {
  const at = await wrongCustomer();
  const { small, large, customerId, share, recount, change } = at;
  const { pallet } = await share();
  const together = [large];
  const { rev } = written(await change(small, { together }));
  expectWritten(await recount(pallet, 300, 0));
  // On its own by now, and somebody saw that it was right before.
  expectWritten(await change(large, { customerId }));
  expectRefused(
    await change(small, { rev, customerId, together }),
    "CHANGED_MEANWHILE",
  );
  expect(await at.customers(small, large)).toEqual(["right", "wrong"]);
});

it("keeps them all when one has left with a truck, until it is taken apart or back", async () => {
  const at = await wrongCustomer();
  const { small, large, share, put, goes, back, change } = at;
  const { pallet } = await share(300, 200);
  const truck = await put([pallet], { pieces: 100, jobId: large });
  await goes(truck);
  for (const jobId of [small, large])
    expect(await change(jobId, { together: [small, large] })).toMatchObject({
      value: {
        error: { code: "SHARED_JOB_HAS_LEFT", values: { job: "FO-12" } },
      },
    });
  expectWritten(await back(truck));
  await at.done(loads.takeOff, { shipmentId: truck, palletIds: [pallet] });
  expectWritten(await change(small, { together: [large] }));
  expect(await at.customers(small, large)).toEqual(["right", "right"]);
});

it("changes ten at most", async () => {
  const at = await wrongCustomer();
  const { more, packed, change, asked } = at;
  const chain: JobId[] = [];
  for (let i = 0; i < MAX_TOGETHER; i++) chain.push(await more(`FO-3${i}`));
  for (const [i, jobId] of chain.slice(1).entries())
    await packed(jobId, 50, [chain[i]!]);
  const { together, count } = asked(await change(chain[4]!));
  expect(count).toBe(MAX_TOGETHER);
  const { small } = at;
  const eleventh = await packed(small, 50, [chain[0]!]);
  expectRefused(await change(chain[4]!), "JOBS_SHARE_TOO_MUCH");
  expectRefused(await change(small, { together }), "JOBS_SHARE_TOO_MUCH");
  // Taken apart again, as the words say.
  await at.store([eleventh]);
  expectWritten(await at.take(eleventh, 10, NEW, { jobId: chain[0] }));
  expectWritten(await change(small));
  expectWritten(await change(chain[4]!, { together }));
  expect(new Set(await at.customers(...chain, small))).toEqual(
    new Set(["right"]),
  );
});
