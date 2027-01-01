/**
 * What the last look at the orders of customers found, each as it happened:
 * jobs that a change left wrong or could not save, an answer that counted for
 * another item or version, and an order that never ended.
 */
import { describe, expect, it } from "vitest";

import * as jobFunctions from "../../convex/stock/jobs";
import { runningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { usualPallet } from "../fixtures/pack-jobs";
import { allowed, sales } from "../fixtures/sales-world";

const [D10, D15, D20] = [day(10), day(15), day(20)];

describe("the jobs of a change", () => {
  it("opens a cancelled job again for boxes that are kept, once it was seen", async () => {
    const w = await runningWorld();
    await w.inStock(w.box, 1_000, 500);
    const orderId = await w.running([w.line(w.box, 1_000)]);
    const { _id: jobId, updatedAt: rev } = await w.job("SO-0001-1");
    await w.floor(jobFunctions.finish, { jobId, rev });
    const [box] = await w.asAgreed(orderId);
    await w.startAnswered(orderId, [
      {
        ...box!,
        deliveries: [{ quantity: pieces(500), fromStock: pieces(500) }],
      },
    ]);
    const { jobs, stock } = (await w.work(orderId))!;
    expect(stock).toEqual([{ line: 1, will: { pieces: 500, on: null } }]);
    expect(jobs).toMatchObject([
      {
        number: "SO-0001-1",
        will: { pieces: 1_000, deliveryOn: null },
        byHand: { cancelled: true },
      },
    ]);
    expect(await w.confirm(orderId)).toMatchObject({
      code: "JOB_CHANGED_BY_HAND",
    });
    expect(
      await w.confirm(orderId, [{ jobId, rev: jobs[0]!.byHand!.rev }]),
    ).toMatchObject({ ok: true });
    expect(await w.job("SO-0001-1")).toMatchObject({
      status: "OPEN",
      ordered: 1_000,
      here: 500,
    });
  });

  it("keeps the boxes a day has no room for with what waits", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    await w.pack("SO-0001-1", 500);
    await w.pack("SO-0001-1", 300);
    const [box] = await w.asAgreed(orderId);
    expect(
      await w.change(orderId, [
        {
          ...box!,
          quantity: pieces(900),
          deliveries: [{ no: 1, quantity: pieces(500), wantedOn: D15 }],
        },
      ]),
    ).toMatchObject({ ok: true });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [400, null],
      "SO-0001-2": [500, D15],
    });
    expect((await w.follow(orderId)).lines[0]).toMatchObject({
      deliveries: [{ state: "HERE", here: 500 }],
      waits: { pieces: 400, here: 300, toMake: 100 },
    });
  });

  it("says before it is confirmed that a job would be too large", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000)]);
    const { perPallet } = await w.job("SO-0001-1");
    await w.pack("SO-0001-1", 200);
    const [box] = await w.asAgreed(orderId);
    const most = 500 * perPallet;
    await w.startAnswered(orderId, [
      {
        ...box!,
        quantity: pieces(most + 501),
        deliveries: [{ quantity: pieces(most + 1), wantedOn: D15 }],
      },
    ]);
    const refusal = {
      code: "JOB_NOT_POSSIBLE",
      reason: "JOB_TOO_MANY_PALLETS",
      field: "lines.0",
    };
    expect(await w.work(orderId)).toMatchObject({ refused: refusal });
    expect(await w.confirm(orderId)).toMatchObject({ ok: false, ...refusal });
  });

  it("leaves boxes with their job when their pallet cannot be shared any more", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 5_000, { [D10]: 1_000 })]);
    // A delivery that was taken back leaves a second job for what waits.
    await w.sendSome(orderId, 1_000, D20);
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    ordered(
      await w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.at(orderId)),
        send: 1,
      }),
    );
    const palletId = await w.pack("SO-0001-2", 500);
    const { _id: jobId } = await w.job("SO-0001-2");
    await w.world.t.run(async (ctx) => {
      const {
        _id,
        _creationTime,
        orderId: _order,
        ...job
      } = (await ctx.db.get(jobId))!;
      const jobs = [{ jobId, pieces: 500 }];
      for (const number of ["A", "B", "C", "D"])
        jobs.push({
          jobId: await ctx.db.insert("stockPackJobs", {
            ...job,
            number,
            numberKey: number,
          }),
          pieces: 1,
        });
      await ctx.db.patch(palletId, { quantity: 504, jobs });
    });

    const [box] = await w.asAgreed(orderId);
    expect(
      await w.change(orderId, [
        {
          ...box!,
          quantity: pieces(1_800),
          deliveries: [
            ...box!.deliveries,
            { quantity: pieces(300), wantedOn: D15 },
          ],
        },
      ]),
    ).toMatchObject({ ok: true });
    expect(await w.job("SO-0001-2")).toMatchObject({ ordered: 500, here: 500 });
    const jobs = Object.values(await w.jobsOf(orderId)).filter(
      ([, , closed]) => !closed,
    );
    expect(jobs).toHaveLength(3);
    expect(jobs).toEqual(
      expect.arrayContaining([
        [1_000, D10],
        [500, null],
        [300, D15],
      ]),
    );
    expect((await w.follow(orderId)).lines[0]!.waits).toMatchObject({
      pieces: 500,
      here: 500,
      toMake: 0,
    });
  });
});

describe("the answers", () => {
  it("asks the price again for another product that was sold at the same one", async () => {
    const w = await runningWorld();
    await w.running([w.line(w.box, 100)]);
    await w.running([w.line(w.tray, 100)]);
    const many = (productId: typeof w.box) => w.line(productId, 1_000);
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [many(w.box)],
      }),
    );
    ordered(
      await w.answer(order, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 200,
      }),
    );
    const save = async (productId: typeof w.box) => {
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          ...w.atOrder(await w.read(order.orderId)),
          lines: [{ ...many(productId), no: 1 }],
        }),
      );
      return (await w.read(order.orderId)).questions;
    };
    // Saving the same item keeps the answer.
    expect(await save(w.box)).toMatchObject([
      { key: "price:1", state: "ANSWERED" },
    ]);
    expect(await save(w.tray)).toMatchObject([
      { key: "price:1", kind: "PRICE_NEEDED", state: "NEW" },
    ]);
  });

  it("takes no answer for the version that runs while the order is changed", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    const [box] = await w.asAgreed(orderId);
    expect(
      await w.start(orderId, [{ ...box!, theirSatang: 450 }]),
    ).toMatchObject({ ok: true });
    const old = (await w.read(orderId, w.fah.as)).questions.find(({ key }) =>
      key.startsWith("old:"),
    )!;
    expect(old).toBeDefined();
    const about = {
      ...w.on({ orderId }),
      key: old.key,
      expectedRevision: old.revision,
    };
    const gone = { ok: false, code: "QUESTION_IS_GONE" };
    const before = await w.changed(orderId, w.fah.as);
    expect(
      allowed(
        await w.fah.as.mutation(sales.ordersQuestions.answer, {
          ...about,
          choice: "OTHER",
          eachSatang: 1,
        }),
      ),
    ).toMatchObject(gone);
    expect(
      allowed(
        await w.fah.as.mutation(sales.ordersQuestions.reopen, {
          ...about,
          ...w.on({ orderId }),
        }),
      ),
    ).toMatchObject(gone);
    expect(await w.changed(orderId, w.fah.as)).toEqual(before);
  });
});

it("ends when all arrived, also after a delivery from stock was taken back", async () => {
  const w = await runningWorld();
  const other = await w.product("BPT-NOP", "Bought in box");
  await usualPallet(w.world, other);
  const lines = [
    w.line(other, 1_000, {}, { text: "Bought in box" }),
    w.line(w.box, 500, { [D15]: 500 }),
  ];
  const orderId = await w.running(lines);
  // Nothing is made of the first one, as the Planner said.
  const job = await w.job("SO-0001-1");
  await w.world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("salesOrderLines").collect())
      if (row.productId === other)
        await ctx.db.patch(row._id, { make: undefined });
    for (const row of await ctx.db.query("salesOrderJobs").collect())
      if (row.jobId === job._id) await ctx.db.delete(row._id);
    await ctx.db.delete(job._id);
  });
  await w.inStock(other, 1_000, 500);
  await w.sendSome(orderId, 500, D15, { line: 1, fromStock: true });
  ordered(
    await w.nok.as.mutation(sales.ordersSends.takeBack, {
      ...(await w.at(orderId)),
      send: 1,
    }),
  );
  expect(await w.rows("salesOrderShipments")).toEqual([]);
  await w.send(await w.pack("SO-0001-2", 500));
  expect((await w.read(orderId)).status).toBe("CLOSED");
});
