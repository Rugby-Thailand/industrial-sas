/**
 * Bought now, delivered later: the order SO-0391 of the drawing, with 2,000
 * boxes on a day and 8,000 trays that wait until Bang Pu Toys needs them.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as jobs from "../../convex/stock/jobs";
import { orderStockWorld, type OrderStockWorld } from "../fixtures/order-stock";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Id<"salesOrders">;
const trays = async (w: OrderStockWorld, orderId: OrderId) =>
  (await w.follow(orderId)).lines[1]!;
const jobOf = async (w: OrderStockWorld, number: number) =>
  (await w.jobs()).find((job) => job.number.endsWith(`-${number}`))!;
/** All 8,000 trays are packed, in eight pallets. */
async function packed() {
  const w = await orderStockWorld();
  const orderId = await w.bangPu();
  const { _id } = await jobOf(w, 2);
  const pallets = [];
  for (let index = 0; index < 8; index += 1)
    pallets.push(await w.pack(_id, 1_000));
  await w.told();
  return { w, orderId, pallets };
}
/** No piece is lost or doubled: every tray is in one place. */
async function addsUp(w: OrderStockWorld, orderId: OrderId) {
  const { deliveries, waits } = await trays(w, orderId);
  expect(
    deliveries.reduce((sum, one) => sum + one.pieces, 0) + (waits?.pieces ?? 0),
  ).toBe(8_000);
  for (const job of await w.jobs()) {
    const lines = (await w.rows("stockPalletLines")).filter(
      ({ jobId }) => jobId === job._id,
    );
    expect(lines.reduce((sum, one) => sum + one.pieces, 0)).toBe(job.here);
    expect(lines.reduce((sum, one) => sum + one.left, 0)).toBe(job.left);
  }
}

describe("What waits until they need it", () => {
  it("is a job without a day, and the order says how far each delivery is", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1, ordered: 2_000, on: day(14) },
      { no: 2, ordered: 8_000, on: null },
    ]);
    const { lines } = await w.follow(orderId);
    expect(lines[0]).toMatchObject({
      deliveries: [{ state: "WAITING", pieces: 2_000, on: day(14), short: 0 }],
    });
    expect(lines[0]).not.toHaveProperty("waits");
    expect(lines[1]).toMatchObject({
      deliveries: [],
      waits: { pieces: 8_000, here: 0, toMake: 8_000 },
    });
    expect(lines[1]!.waits).not.toHaveProperty("ready");
  });

  it("makes no job when they are only made when needed", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu({ whenNeeded: true });
    expect(await w.jobsOf(orderId)).toMatchObject([{ no: 1, ordered: 2_000 }]);
    expect(await trays(w, orderId)).toMatchObject({
      whenNeeded: true,
      waits: { pieces: 8_000, here: 0, toMake: 0 },
    });
  });
});

describe("Some of what is here", () => {
  it("goes without asking anybody, and the rest stays, in the same version", async () => {
    const { w, orderId } = await packed();
    const sent = ordered(await w.send(orderId, 3_000));
    expect(sent).toMatchObject({ status: "RUNNING", versionNo: 1 });
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 5_000, on: null, here: 5_000 },
      { no: 3, ordered: 3_000, on: day(17), here: 3_000 },
    ]);
    expect(await trays(w, orderId)).toMatchObject({
      deliveries: [
        { kind: "SEND", no: 1, state: "HERE", pieces: 3_000, on: day(17) },
      ],
      waits: { pieces: 5_000, here: 5_000, ready: { due: false } },
    });
    await addsUp(w, orderId);
  });

  it("takes a part of a pallet when it has to", async () => {
    const { w, orderId } = await packed();
    ordered(await w.send(orderId, 2_500));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 5_500, here: 5_500 },
      { no: 3, ordered: 2_500, here: 2_500 },
    ]);
    await addsUp(w, orderId);
  });

  it("is all of it: then the job itself gets the day", async () => {
    const { w, orderId } = await packed();
    ordered(await w.send(orderId, 8_000));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 8_000, on: day(17), here: 8_000 },
    ]);
    expect(await trays(w, orderId)).not.toHaveProperty("waits");
    await addsUp(w, orderId);
  });

  it("is never more than there is", async () => {
    const { w, orderId } = await packed();
    expect(allowed(await w.send(orderId, 9_000))).toMatchObject({
      code: "MORE_THAN_WAITS",
      numbers: { wanted: 9_000, left: 8_000 },
    });
    ordered(await w.send(orderId, 3_000));
    expect(allowed(await w.send(orderId, 5_001))).toMatchObject({
      code: "MORE_THAN_WAITS",
      numbers: { wanted: 5_001, left: 5_000 },
    });
  });

  it("goes once when somebody taps twice, or two people send at once", async () => {
    const { w, orderId } = await packed();
    const args = {
      ...(await w.now(orderId)),
      line: 2,
      quantity: pieces(5_000),
      on: day(17),
    };
    const [one, again, other] = await Promise.all([
      w.nok.as.mutation(sales.ordersSends.send, args),
      w.nok.as.mutation(sales.ordersSends.send, args),
      w.office.as.mutation(sales.ordersSends.send, {
        ...args,
        requestId: w.requestId(),
      }),
    ]);
    expect(ordered(one).replayed).toBe(false);
    expect(ordered(again).replayed).toBe(true);
    expect(allowed(other)).toMatchObject({
      code: "VERSION_CONFLICT",
      changedBy: "Nok",
    });
    expect((await trays(w, orderId)).waits).toMatchObject({ pieces: 3_000 });
    await addsUp(w, orderId);
  });

  it("follows the truck: here, left, arrived, and what is left for the item", async () => {
    const { w, orderId, pallets } = await packed();
    ordered(await w.send(orderId, 2_000));
    const goes = (await w.rows("stockPalletLines")).filter(
      ({ jobId, here }) => here && jobId !== undefined,
    );
    const job = await jobOf(w, 3);
    const mine = goes
      .filter(({ jobId }) => jobId === job._id)
      .map(({ palletId }) => palletId);
    expect(mine).toHaveLength(2);
    expect(pallets).toEqual(expect.arrayContaining(mine));
    const truck = await w.load([mine[0]!]);
    await w.leave(truck);
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { state: "HERE", here: 1_000, left: 1_000, arrived: 0 },
    ]);
    const second = await w.load([mine[1]!]);
    await w.leave(second);
    expect(await trays(w, orderId)).toMatchObject({
      left: 2_000,
      deliveries: [{ state: "LEFT", left: 2_000 }],
    });
    await w.arrive(truck);
    await w.arrive(second);
    expect(await trays(w, orderId)).toMatchObject({
      left: 2_000,
      arrived: 2_000,
      deliveries: [{ state: "ARRIVED", arrived: 2_000 }],
      waits: { pieces: 6_000 },
    });
    await addsUp(w, orderId);
  });
});

describe("Some that is not made yet", () => {
  it("asks the Planner, and moves the work only after the yes", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    // 2,000 of the 8,000 are packed. They go with what was asked for first.
    const { _id } = await jobOf(w, 2);
    await w.pack(_id, 1_000);
    await w.pack(_id, 1_000);
    ordered(await w.send(orderId, 3_000));
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      { no: 2, ordered: 8_000, on: null },
    ]);
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { state: "ASKED", pieces: 3_000 },
    ]);
    expect(
      allowed(await w.krit.as.query(sales.ordersReads.waiting, {})).orders,
    ).toMatchObject([{ orderId, open: [{ step: "PLAN", count: 1 }] }]);
    expect(
      allowed(await w.krit.as.query(sales.ordersReads.waitingCount, {})),
    ).toEqual({ count: 1, more: false });
    const { questions } = await w.read(orderId, w.krit.as);
    expect(questions).toMatchObject([
      {
        key: "send:1",
        kind: "SEND",
        step: "PLAN",
        line: 2,
        send: { no: 1, quantity: pieces(3_000), on: day(17) },
        choices: ["TAKE", "OTHER"],
        mayReopen: false,
      },
    ]);
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1 },
      // The packed ones keep their stickers, so the new number is of the rest.
      { no: 2, ordered: 3_000, on: day(17), here: 2_000 },
      { no: 3, ordered: 5_000, on: null, here: 0 },
    ]);
    expect(await trays(w, orderId)).toMatchObject({
      deliveries: [{ state: "PACKED", here: 2_000, pieces: 3_000 }],
      waits: { pieces: 5_000, here: 0, toMake: 5_000 },
    });
    expect(
      (await w.read(orderId)).questions.filter(({ kind }) => kind === "SEND"),
    ).toEqual([]);
    expect(
      allowed(await w.krit.as.query(sales.ordersReads.waitingCount, {})).count,
    ).toBe(0);
    await addsUp(w, orderId);
  });

  it("goes on another day when the Planner says so", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    ordered(await w.send(orderId, 3_000));
    expect(
      allowed(
        await w.answer({ orderId }, w.krit.as, "send:1", {
          choice: "OTHER",
          on: day(-1),
        }),
      ),
    ).toMatchObject({ code: "FIELD_INVALID", field: "on" });
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", {
        choice: "OTHER",
        on: day(20),
      }),
    );
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { state: "WAITING", on: day(20), wantedOn: day(17) },
    ]);
    expect((await w.jobsOf(orderId)).find(({ no }) => no === 3)).toMatchObject({
      ordered: 3_000,
      on: day(20),
    });
    // Answered: the same question is not there a second time.
    const { answers } = await w.read(orderId);
    expect(
      allowed(
        await w.krit.as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key: "send:1",
          expectedRevision: 1,
          choice: "TAKE",
        }),
      ),
    ).toMatchObject({ code: "QUESTION_IS_GONE" });
    expect((await w.read(orderId)).answers).toBe(answers);
  });

  it("makes a job then, for what was only to be made when needed", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu({ whenNeeded: true });
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect(await w.jobsOf(orderId)).toMatchObject([
      { no: 1, ordered: 2_000 },
      { no: 2, ordered: 3_000, on: day(17) },
    ]);
    expect(await trays(w, orderId)).toMatchObject({
      waits: { pieces: 5_000, toMake: 0 },
    });
  });

  it("does not ask somebody who plans the work themselves", async () => {
    const w = await orderStockWorld();
    const both = await w.member("Both", "SALES_CONTACT", "SALES_PLANNER");
    const orderId = await w.bangPu();
    ordered(await w.send(orderId, 3_000, {}, both.as));
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { state: "WAITING" },
    ]);
  });

  it("is refused for a day in the past or a line that is not there", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    for (const [more, field] of [
      [{ on: day(-1) }, "on"],
      [{ on: "2027-02-30" }, "on"],
      [{ on: day(800) }, "on"],
      [{ line: 9 }, "line"],
      [{ quantity: pieces(0) }, "quantity"],
    ] as const)
      expect(allowed(await w.send(orderId, 1_000, more))).toMatchObject({
        code: "FIELD_INVALID",
        field,
      });
    expect(await w.rows("salesOrderSends")).toEqual([]);
  });
});

describe("Taking one back", () => {
  it("lets it wait again, packed or asked", async () => {
    const { w, orderId } = await packed();
    ordered(await w.send(orderId, 3_000));
    const back = async (send: number) =>
      w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send,
      });
    ordered(await back(1));
    expect(await trays(w, orderId)).toMatchObject({
      deliveries: [],
      waits: { pieces: 8_000, here: 8_000 },
    });
    expect(allowed(await back(1))).toMatchObject({ code: "NOT_FOUND" });
    // Two jobs keep them now, and both give theirs.
    ordered(await w.send(orderId, 6_000));
    await addsUp(w, orderId);
    expect((await trays(w, orderId)).waits).toMatchObject({
      pieces: 2_000,
      here: 2_000,
    });
  });

  it("takes the question away with it", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send: 1,
      }),
    );
    expect((await w.read(orderId, w.krit.as)).questions).toEqual([]);
    expect(
      allowed(await w.krit.as.query(sales.ordersReads.waitingCount, {})).count,
    ).toBe(0);
  });

  it("cancels the job of what is only made when needed", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu({ whenNeeded: true });
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    ordered(
      await w.nok.as.mutation(sales.ordersSends.takeBack, {
        ...(await w.now(orderId)),
        send: 1,
      }),
    );
    expect((await w.jobsOf(orderId))[1]).toMatchObject({ status: "CLOSED" });
    expect((await trays(w, orderId)).waits).toMatchObject({
      pieces: 8_000,
      toMake: 0,
    });
  });

  it("is refused once it is on a truck or left", async () => {
    const { w, orderId } = await packed();
    ordered(await w.send(orderId, 1_000));
    const job = await jobOf(w, 3);
    const { palletId } = (await w.rows("stockPalletLines")).find(
      ({ jobId, here }) => jobId === job._id && here,
    )!;
    const truck = await w.load([palletId]);
    const back = async () =>
      allowed(
        await w.nok.as.mutation(sales.ordersSends.takeBack, {
          ...(await w.now(orderId)),
          send: 1,
        }),
      );
    expect(await back()).toMatchObject({ code: "ON_A_TRUCK" });
    await w.leave(truck);
    expect(await back()).toMatchObject({ code: "ALREADY_LEFT" });
  });
});

describe("Somebody changes a job by hand", () => {
  it("shows as short, and the order goes on", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    const job = await jobOf(w, 3);
    const change = async (fields: object) =>
      w.floor(jobs.change, {
        jobId: job._id,
        rev: (await w.jobs()).find(({ _id }) => _id === job._id)!.updatedAt,
        ...fields,
      });
    await change({ ordered: 2_500, deliveryOn: day(30) });
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { short: 500, on: day(17), jobs: [{ deliveryOn: day(30) }] },
    ]);
    await w.floor(jobs.finish, {
      jobId: job._id,
      rev: (await w.jobs()).find(({ _id }) => _id === job._id)!.updatedAt,
    });
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { short: 3_000, state: "WAITING", jobs: [{ cancelled: true }] },
    ]);
    // It is made again after all, by hand: the order follows.
    await change({ ordered: 3_000 });
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { short: 0, state: "WAITING" },
    ]);
  });

  it("still keeps them when somebody gave their job a day, and makes no more", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    const job = await jobOf(w, 2);
    await w.floor(jobs.change, {
      jobId: job._id,
      rev: job.updatedAt,
      deliveryOn: day(9),
    });
    expect((await trays(w, orderId)).waits).toMatchObject({
      pieces: 8_000,
      toMake: 8_000,
      jobs: [{ deliveryOn: day(9) }],
    });
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect(
      (await w.jobs())
        .filter(({ productId }) => productId === w.tray)
        .map(({ ordered: count }) => count)
        .sort(),
    ).toEqual([3_000, 5_000]);
  });

  it("says what a job for the same item outside of the order is", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    await w.floor(jobs.create, {
      number: "FO-9001",
      customerId: w.customerId,
      productId: w.tray,
      ordered: 8_000,
      perPallet: 1_000,
      deliveryOn: null,
    });
    expect(await trays(w, orderId)).toMatchObject({
      otherJobs: [{ number: "FO-9001", ordered: 8_000 }],
      waits: { pieces: 8_000, toMake: 8_000 },
    });
  });

  it("asks for a new job when the one that kept them was cancelled", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    const job = await jobOf(w, 2);
    await w.floor(jobs.finish, { jobId: job._id, rev: job.updatedAt });
    expect((await trays(w, orderId)).waits).toMatchObject({
      pieces: 8_000,
      here: 0,
      toMake: 0,
      jobs: [{ cancelled: true }],
    });
    ordered(await w.send(orderId, 3_000));
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:1", { choice: "TAKE" }),
    );
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { state: "WAITING", short: 0, jobs: [{ ordered: 3_000 }] },
    ]);
  });
});

describe("More leaves than was sent", () => {
  /** 600 of a pallet of 1,000 go, and the others are asked for. */
  async function asked(amount: number, more?: number) {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    const pallet = await w.pack((await jobOf(w, 2))._id, 1_000);
    ordered(await w.send(orderId, 600));
    ordered(await w.send(orderId, amount, { on: day(20) }));
    if (more) ordered(await w.send(orderId, more, { on: day(21) }));
    return { w, orderId, pallet };
  }
  const askedNow = async (w: OrderStockWorld, orderId: OrderId) =>
    (await w.read(orderId, w.krit.as)).questions.flatMap(({ kind, send }) =>
      kind === "SEND" ? [send!.quantity.units] : [],
    );

  it("asks the Planner for what still waits, and no more is made", async () => {
    const { w, orderId, pallet } = await asked(7_400);
    expect(await askedNow(w, orderId)).toEqual([7_400]);
    await w.leave(await w.load([pallet]));
    await w.told();

    expect(await askedNow(w, orderId)).toEqual([7_000]);
    expect(await trays(w, orderId)).toMatchObject({
      left: 1_000,
      deliveries: [{ pieces: 600 }, { state: "ASKED", pieces: 7_000 }],
    });
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:2", { choice: "TAKE" }),
    );
    const made = (await w.jobsOf(orderId)).filter(({ no }) => no > 1);
    expect(made.reduce((sum, job) => sum + job.ordered, 0)).toBe(8_000);
  });

  it("is in the history, with the number that is asked now", async () => {
    const { w, orderId, pallet } = await asked(7_050, 350);
    const events = async () =>
      allowed(
        await w.krit.as.query(sales.ordersReads.history, { orderId }),
      ).events.filter(({ kind }) => kind.startsWith("SEND_"));
    expect(await events()).toEqual([]);
    await w.leave(await w.load([pallet]));
    await w.told();
    const facts = { item: "Tray insert", by: expect.any(String) };
    expect(await events()).toHaveLength(2);
    expect(await events()).toEqual(
      expect.arrayContaining([
        // Nothing is left for the last one, and it had 350.
        expect.objectContaining({
          ...facts,
          kind: "SEND_TAKEN_BACK",
          send: { no: 3, quantity: pieces(350), on: day(21) },
        }),
        expect.objectContaining({
          ...facts,
          kind: "SEND_LESS",
          send: { no: 2, quantity: pieces(7_000), on: day(20) },
        }),
      ]),
    );
  });

  it("does not take a yes to the number from before", async () => {
    const { w, orderId, pallet } = await asked(7_400);
    const old = (await w.read(orderId, w.krit.as)).questions.find(
      ({ key }) => key === "send:2",
    )!;
    await w.leave(await w.load([pallet]));
    await w.told();
    expect(
      allowed(
        await w.krit.as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key: old.key,
          expectedRevision: old.revision,
          choice: "TAKE",
        }),
      ),
    ).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
  });

  it("takes the last one that was asked away when nothing is left for it", async () => {
    const { w, orderId, pallet } = await asked(7_050, 350);
    await w.leave(await w.load([pallet]));
    await w.told();
    expect(await askedNow(w, orderId)).toEqual([7_000]);
    expect((await w.rows("salesOrders"))[0]!.open).toEqual([
      { step: "PLAN", count: 1 },
    ]);
    expect((await trays(w, orderId)).deliveries).toMatchObject([
      { no: 1 },
      { no: 2, pieces: 7_000 },
    ]);
  });

  it("looks again with the yes, when the order did not hear of the truck yet", async () => {
    const { w, orderId, pallet } = await asked(7_400);
    await w.leave(await w.load([pallet]));
    await w.told();
    // As it was before the order heard of it.
    await w.world.t.run(async (ctx) => {
      for (const one of await ctx.db.query("salesOrderSends").collect())
        if (one.no === 2)
          await ctx.db.patch(one._id, { quantity: pieces(7_400) });
    });
    ordered(
      await w.answer({ orderId }, w.krit.as, "send:2", { choice: "TAKE" }),
    );
    expect(await trays(w, orderId)).toMatchObject({
      deliveries: [{ pieces: 600 }, { pieces: 7_000, short: 0 }],
    });
    const made = (await w.jobsOf(orderId)).filter(({ no }) => no > 1);
    expect(made.reduce((sum, job) => sum + job.ordered, 0)).toBe(8_000);
  });
});
