import { describe, expect, it } from "vitest";

import { expectDenied } from "../fixtures/domain-results";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type Id = Awaited<ReturnType<RunningWorld["running"]>>;
const [D10, D15, D20] = [day(10), day(15), day(20)];

/** 3,000 boxes for day 15: SO-0001-1. */
const boxes = async (w: RunningWorld) =>
  w.running([w.line(w.box, 3_000, { [D15]: 3_000 })]);
const only = async (w: RunningWorld, orderId: Id, amount: number, on = D15) => {
  const [first] = await w.asAgreed(orderId);
  const quantity = pieces(amount);
  return [
    {
      ...first!,
      quantity,
      deliveries: [{ no: 1, quantity, wantedOn: on }],
    },
  ];
};

describe("a change of a running order", () => {
  it("is a new version, and the order runs as it was until it is agreed", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const started = await w.start(orderId, await only(w, orderId, 2_500));
    expect(started).toMatchObject({
      ok: true,
      status: "RUNNING",
      changing: "CHECK",
      versionNo: 2,
    });
    // As it runs, with what is worked on beside it.
    expect(await w.read(orderId)).toMatchObject({
      status: "RUNNING",
      versionNo: 1,
      change: { status: "CHECK", versionNo: 2 },
      lines: [{ quantity: pieces(3_000) }],
      questions: [{ kind: "PRICE_NEEDED", state: "ANSWERED" }],
      // Parts of it still go as it is agreed now.
      actions: ["sendSome"],
    });
    expect(await w.changed(orderId)).toMatchObject({
      status: "CHECK",
      versionNo: 2,
      lines: [{ no: 1, quantity: pieces(2_500) }],
      questions: [],
      actions: ["save", "ask", "confirm", "giveUp"],
      offer: { money: { netSatang: 1_250_000 } },
    });
    expect(await w.work(orderId)).toEqual({
      jobs: [
        {
          kind: "CHANGE",
          line: 1,
          jobId: (await w.job("SO-0001-1"))._id,
          number: "SO-0001-1",
          now: { pieces: 3_000, deliveryOn: D15 },
          will: { pieces: 2_500, deliveryOn: D15 },
        },
      ],
      stock: [],
    });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [3_000, D15] });

    const confirmed = await w.confirm(orderId);
    expect(confirmed).toMatchObject({ status: "RUNNING", versionNo: 2 });
    expect(confirmed).not.toHaveProperty("changing");
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_500, D15] });
    const after = await w.read(orderId);
    expect(after).toMatchObject({
      status: "RUNNING",
      versionNo: 2,
      open: [],
      versions: [
        { versionNo: 2, confirmed: { way: "LINE", by: "Nok" } },
        { versionNo: 1 },
      ],
    });
    expect(after).not.toHaveProperty("change");
    expect(
      (await w.events(orderId)).slice(0, 4).map(({ kind }) => kind),
    ).toEqual([
      "JOBS_CHANGED",
      "CHANGE_APPLIED",
      "CONFIRMED",
      "CHANGE_STARTED",
    ]);
  });

  it("has the sums and the made boxes of SO-0389", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }, { theirSatang: 2_074 }),
    ]);
    const total = async () =>
      (await w.changed(orderId)).offer!.money.totalSatang;
    expect(await total()).toBe(6_657_540);
    await w.pack("SO-0001-1", 1_544);
    await w.start(orderId, await only(w, orderId, 2_500));
    expect(await total()).toBe(5_547_950);
    expect(
      allowed(
        await w.nok.as.mutation(sales.orders.save, {
          ...(await w.at(orderId)),
          lines: await only(w, orderId, 900),
        }),
      ),
    ).toMatchObject({ code: "LESS_THAN_PACKED", packed: 1_544 });
    expect(await w.confirm(orderId)).toMatchObject({ versionNo: 2 });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_500, D15] });
  });

  it("asks only for what is changed: a day, a price, an item", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }),
      w.line(w.tray, 8_000),
    ]);
    const [box, tray] = await w.asAgreed(orderId);
    expect(
      await w.start(orderId, [
        { ...box!, deliveries: [{ ...box!.deliveries[0]!, wantedOn: D10 }] },
        { ...tray!, theirSatang: 450 },
        {
          kind: "TEXT",
          text: "Pallet cover",
          unit: "ใบ",
          quantity: pieces(5),
          deliveries: [],
        },
      ]),
    ).toMatchObject({ changing: "CHECK" });
    expect((await w.changed(orderId)).questions).toMatchObject([
      { kind: "DAY", day: { theirs: D10, ours: D15 } },
      { kind: "PRICE_DIFFERS", price: { theirSatang: 450, ourSatang: 500 } },
      { kind: "PRICE_NEEDED", line: 3 },
    ]);
    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.ask, w.on({ orderId })),
    );
    // It waits for them by the rules of every order.
    expect(
      allowed(await w.krit.as.query(sales.ordersReads.waiting, {})).orders,
    ).toMatchObject([
      { orderId, status: "RUNNING", change: { status: "CHECK", versionNo: 2 } },
    ]);
    const answer = async (as: typeof w.nok.as, key: string, values: object) => {
      const { revision } = (await w.changed(orderId, as)).questions.find(
        (one) => one.key === key,
      )!;
      ordered(
        await as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key,
          expectedRevision: revision,
          choice: "KEEP",
          ...values,
        }),
      );
    };
    await answer(w.krit.as, `day:${D10}`, {});
    await answer(w.fah.as, "price:2", { choice: "TAKE" });
    await answer(w.fah.as, "price:3", { choice: "OTHER", eachSatang: 9_000 });
    // We keep day 15, so they have to agree first. The jobs wait for that.
    expect(await w.confirm(orderId)).toMatchObject({
      status: "RUNNING",
      changing: "SENT",
    });
    expect(await w.changed(orderId)).toMatchObject({
      status: "SENT",
      agreement: "WAITING",
      differs: { days: [{ theirs: D10, ours: D15 }] },
      actions: ["agree", "refuse", "startAnyway", "giveUp"],
    });
    ordered(
      await w.nok.as.mutation(sales.ordersConfirm.agree, {
        ...(await w.at(orderId)),
        versionNo: 2,
        name: "Khun Malee",
      }),
    );
    expect(await w.read(orderId)).toMatchObject({
      status: "RUNNING",
      versionNo: 2,
      agreement: "AGREED",
      agreedBy: "Khun Malee",
      // 3,000 at 5.00, 8,000 at 4.50 and 5 at 90.00.
      offer: { money: { netSatang: 1_500_000 + 3_600_000 + 45_000 } },
    });
    // Nothing for the jobs in it, so they are as they were.
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [3_000, D15],
      "SO-0001-2": [8_000, null],
    });
  });

  it("moves a job, adds one and closes one, all or nothing", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 5_000, { [D10]: 2_000, [D15]: 3_000 }),
      w.line(w.tray, 1_000, { [D15]: 1_000 }),
    ]);
    const [box] = await w.asAgreed(orderId);
    await w.pack("SO-0001-1", 500);
    await w.start(orderId, [
      {
        ...box!,
        quantity: pieces(6_000),
        deliveries: [
          { no: 1, quantity: pieces(2_000), wantedOn: D20 },
          { no: 2, quantity: pieces(3_000), wantedOn: D15 },
          { quantity: pieces(400), wantedOn: D15 },
        ],
      },
      w.line(w.tray, 700, { [D20]: 700 }),
    ]);
    // The tray came as a new item, so its price is the last one.
    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.answer, {
        ...w.on({ orderId }),
        key: `day:${D20}`,
        expectedRevision: (await w.changed(orderId)).questions.find(
          ({ kind }) => kind === "DAY",
        )!.revision,
        choice: "KEEP",
      }),
    );
    // Nok keeps the first day with that; the new day is only for the rest.
    const before = await w.jobsOf(orderId);
    expect(await w.confirm(orderId)).toMatchObject({ changing: "SENT" });
    expect(await w.jobsOf(orderId)).toEqual(before);
    ordered(
      await w.nok.as.mutation(sales.ordersConfirm.startAnyway, {
        ...(await w.at(orderId)),
      }),
    );
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [2_000, D10],
      "SO-0001-2": [3_400, D15],
      "SO-0001-3": [1_000, D15, "CANCELLED"],
      "SO-0001-4": [600, null],
      "SO-0001-5": [700, D20],
    });
    // The order has it no longer, and its number is free on the floor.
    expect(
      (await w.read(orderId)).jobs.map(({ number }) => number),
    ).not.toContain("SO-0001-3");
  });

  it("gives the day to a job that is not needed for what waits", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 5_000, { [D10]: 1_000 })]);
    // Some goes on a day and waits again: two jobs keep what has none.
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
    await w.pack("SO-0001-2", 100);
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [1_000, D10],
      "SO-0001-2": [3_000, null],
      "SO-0001-3": [1_000, null],
    });
    // The 100 go on that day with their own job: nothing is made and ended at
    // once, as the other job is enough for what still waits.
    const [box] = await w.asAgreed(orderId);
    const quantity = pieces(1_000);
    expect(
      await w.change(orderId, [
        {
          ...box!,
          quantity: pieces(2_900),
          deliveries: [...box!.deliveries, { quantity, wantedOn: D15 }],
        },
      ]),
    ).toMatchObject({ ok: true });
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [1_000, D10],
      "SO-0001-2": [1_000, D15],
      "SO-0001-3": [900, null],
    });
    expect(await w.job("SO-0001-2")).toMatchObject({ here: 100 });
  });

  it("cannot go under what is packed or sent, and says how many", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const sent = await w.pack("SO-0001-1", 1_000);
    await w.pack("SO-0001-1", 700);
    await w.send(sent);
    for (const [lines, field] of [
      [await only(w, orderId, 1_699), "lines.0.quantity"],
      [[w.line(w.tray, 10)], "lines"],
      [
        [{ ...(await only(w, orderId, 3_000))[0]!, productId: w.tray }],
        "lines.0.quantity",
      ],
    ] as const)
      expect(await w.start(orderId, [...lines])).toEqual({
        ok: false,
        code: "LESS_THAN_PACKED",
        field,
        packed: 1_700,
        // It is not in the sent lines, so its name says which one.
        ...(field === "lines" ? { item: "Shipping box" } : {}),
      });
    expect((await w.read(orderId)).versions).toHaveLength(1);
    // Packed while somebody worked on it: refused then, with nothing half.
    await w.start(orderId, await only(w, orderId, 1_700));
    await w.pack("SO-0001-1", 300);
    expect(await w.work(orderId)).toEqual({
      refused: {
        code: "LESS_THAN_PACKED",
        field: "lines.0.quantity",
        packed: 2_000,
      },
      jobs: [],
      stock: [],
    });
    expect(await w.confirm(orderId)).toMatchObject({
      code: "LESS_THAN_PACKED",
      packed: 2_000,
    });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [3_000, D15] });
    expect(await w.changed(orderId)).toMatchObject({ status: "CHECK" });
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...(await w.at(orderId)),
        lines: await only(w, orderId, 2_000),
      }),
    );
    expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [2_000, D15] });
  });

  it("says what somebody changed by hand, and does not write over it", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }),
      w.line(w.tray, 8_000),
    ]);
    await w.byHand("SO-0001-1", { ordered: 3_200, deliveryOn: D20 });
    await w.byHand("SO-0001-2", { ordered: 8_100 });
    const [box, tray] = await w.asAgreed(orderId);
    await w.start(orderId, [
      { ...(await only(w, orderId, 3_500))[0]!, no: box!.no! },
      tray!,
    ]);
    const { _id: jobId, updatedAt: rev } = await w.job("SO-0001-1");
    expect(await w.work(orderId)).toMatchObject({
      jobs: [
        {
          now: { pieces: 3_200, deliveryOn: D20 },
          will: { pieces: 3_500, deliveryOn: D15 },
          byHand: {
            told: { pieces: 3_000, deliveryOn: D15 },
            cancelled: false,
            rev,
          },
        },
      ],
    });
    expect(await w.confirm(orderId)).toMatchObject({
      code: "JOB_CHANGED_BY_HAND",
    });
    // Seen as it was before somebody changed it once more.
    await w.byHand("SO-0001-1", { ordered: 3_300 });
    expect(await w.confirm(orderId, [{ jobId, rev }])).toMatchObject({
      code: "JOB_CHANGED_BY_HAND",
    });
    const now = await w.job("SO-0001-1");
    expect(
      await w.confirm(orderId, [{ jobId, rev: now.updatedAt }]),
    ).toMatchObject({ status: "RUNNING", versionNo: 2 });
    // The trays were not in the change, so what somebody did stays.
    expect(await w.jobsOf(orderId)).toEqual({
      "SO-0001-1": [3_500, D15],
      "SO-0001-2": [8_100, null],
    });
  });

  it("says that a job makes another product, and its pieces count", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }),
      w.line(w.tray, 8_000),
    ]);
    for (const number of ["SO-0001-1", "SO-0001-2"])
      await w.byHand(number, { productId: w.lid });
    await w.told();
    const otherProduct = {
      productId: w.lid,
      sku: "BPT-LID",
      name: "Lid of the box",
    };
    const follow = async () =>
      allowed(await w.nok.as.query(sales.ordersFollow.get, { orderId }))!;
    expect(await follow()).toMatchObject({
      lines: [
        { deliveries: [{ jobs: [{ number: "SO-0001-1", otherProduct }] }] },
        { waits: { jobs: [{ number: "SO-0001-2", otherProduct }] } },
      ],
    });
    const { events } = allowed(
      await w.nok.as.query(sales.ordersReads.history, { orderId }),
    );
    expect(events.filter(({ kind }) => kind === "JOBS_CHANGED")).toMatchObject([
      { jobs: ["SO-0001-2"], item: "Lid of the box" },
      { jobs: ["SO-0001-1"], item: "Lid of the box" },
    ]);

    await w.pack("SO-0001-1", 500);
    expect((await follow()).lines[0]!.deliveries).toMatchObject([
      { here: 500, state: "PACKED" },
    ]);
    // What is packed of it does not stop a change of the order.
    const [box, tray] = await w.asAgreed(orderId);
    await w.start(orderId, [
      { ...(await only(w, orderId, 3_500))[0]!, no: box!.no! },
      tray!,
    ]);
    expect(await w.work(orderId)).toMatchObject({
      jobs: [
        {
          number: "SO-0001-1",
          byHand: {
            told: { pieces: 3_000, deliveryOn: D15 },
            otherProduct: true,
          },
        },
      ],
    });
    expect(await w.confirm(orderId)).toMatchObject({
      code: "JOB_CHANGED_BY_HAND",
    });
    const { _id: jobId, updatedAt: rev } = await w.job("SO-0001-1");
    expect(await w.confirm(orderId, [{ jobId, rev }])).toMatchObject({
      status: "RUNNING",
      versionNo: 2,
    });
    expect(await w.job("SO-0001-1")).toMatchObject({
      productId: w.lid,
      ordered: 3_500,
    });
  });

  it("can be given up, and the order is as if nobody had touched it", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const before = await w.read(orderId);
    await w.start(orderId, await only(w, orderId, 9_000), { poNumber: "PO-2" });
    expect((await w.changed(orderId)).questions).toMatchObject([
      { kind: "PRICE_NEEDED", state: "NEW" },
    ]);
    // An order is dropped, a change is given up.
    expect(
      allowed(await w.nok.as.mutation(sales.orders.drop, await w.at(orderId))),
    ).toMatchObject({ code: "STEP_IS_OVER" });
    const args = await w.at(orderId);
    for (const replayed of [false, true])
      expect(
        ordered(await w.nok.as.mutation(sales.ordersChange.giveUp, args)),
      ).toMatchObject({ status: "RUNNING", versionNo: 1, replayed });
    const after = await w.read(orderId);
    const {
      revision: _,
      updatedAt: __,
      versions,
      answers: ___,
      ...rest
    } = after;
    expect(before).toMatchObject(rest);
    expect(versions).toMatchObject([
      { versionNo: 2, givenUp: { by: "Nok" } },
      { versionNo: 1 },
    ]);
    expect(
      allowed(await w.nok.as.query(sales.ordersReads.waiting, {})).orders,
    ).toEqual([]);
    // The next change does not take the number again.
    expect(await w.start(orderId, await only(w, orderId, 2_900))).toMatchObject(
      { versionNo: 3 },
    );
  });

  it("asks about the credit limit and a low price only when it got worse", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    // 3,000 at 5.00 is 16,050.00 with VAT.
    await w.limit(w.customerId, 1_500_000);
    await w.start(orderId, await only(w, orderId, 2_900));
    expect((await w.changed(orderId)).questions).toEqual([]);
    const save = async (amount: number) => {
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          ...(await w.at(orderId)),
          lines: await only(w, orderId, amount),
        }),
      );
      return (await w.changed(orderId)).questions;
    };
    // Exactly as agreed, although that is over the limit now.
    expect(await save(3_000)).toEqual([]);
    expect(await save(3_100)).toMatchObject([
      { kind: "CREDIT", credit: { totalSatang: 1_658_500, owedSatang: 0 } },
    ]);
    // With a deposit first, the jobs wait for it and the order runs on.
    const [question] = (await w.changed(orderId)).questions;
    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.answer, {
        ...w.on({ orderId }),
        key: "credit",
        expectedRevision: question!.revision,
        choice: "DEPOSIT",
      }),
    );
    expect(await w.confirm(orderId)).toMatchObject({ changing: "DEPOSIT" });
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [3_000, D15] });
    expect((await w.changed(orderId)).deposit).toMatchObject({
      dueSatang: 497_550,
    });
    ordered(
      await w.nok.as.mutation(sales.ordersDeposit.came, {
        ...(await w.at(orderId)),
        amountSatang: 497_550,
        on: day(0),
        way: "TRANSFER",
      }),
    );
    expect(await w.jobsOf(orderId)).toEqual({ "SO-0001-1": [3_100, D15] });
    expect(await w.read(orderId)).toMatchObject({
      versionNo: 2,
      deposit: { complete: true },
    });
  });

  it("refuses the second of two people, and does nothing twice", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const args = {
      ...(await w.at(orderId)),
      lines: await only(w, orderId, 2_500),
    };
    const as = w.nok.as;
    const first = ordered(await as.mutation(sales.ordersChange.start, args));
    expect(ordered(await as.mutation(sales.ordersChange.start, args))).toEqual({
      ...first,
      replayed: true,
    });
    expect(
      allowed(
        await as.mutation(sales.ordersChange.start, {
          ...args,
          requestId: w.requestId(),
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT", changedBy: "Nok" });
    expect(await w.start(orderId, args.lines)).toMatchObject({
      code: "STEP_IS_OVER",
    });
    const both = await Promise.all([w.confirm(orderId), w.confirm(orderId)]);
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    expect((await w.read(orderId)).versions).toHaveLength(2);
    expect(
      (await w.events(orderId)).filter(({ kind }) => kind === "JOBS_CHANGED"),
    ).toHaveLength(1);
  });

  it("is Customer contact's, and no price in it is told to the Planner", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const at = await w.at(orderId);
    for (const as of [w.krit.as, w.fah.as, w.korn.as, w.beam.as]) {
      expectDenied(
        await as.mutation(sales.ordersChange.start, { ...at, lines: [] }),
      );
      expectDenied(await as.mutation(sales.ordersChange.giveUp, at));
    }
    expect(
      allowed(
        await w.other.mutation(sales.ordersChange.start, { ...at, lines: [] }),
      ),
    ).toMatchObject({ code: "NOT_FOUND" });
    const [first] = await only(w, orderId, 3_100);
    await w.start(orderId, [{ ...first!, theirSatang: 499 }], {
      said: "Please 4.99",
    });
    // Without ids and times, which can have any digits in them.
    const read = JSON.stringify(
      [
        await w.read(orderId, w.krit.as),
        await w.changed(orderId, w.krit.as),
        await w.work(orderId, w.krit.as),
        await w.events(orderId, w.krit.as),
      ],
      (key, value) => (/(Id|At|^at)$/u.test(key) ? undefined : value),
    );
    expect(read).toContain("3100");
    for (const secret of ["499", "500", "atang", "Please", "PRICE_DIFFERS"])
      expect(read).not.toContain(secret);
    expect(await w.work(orderId, w.other)).toBeNull();
    expectDenied(
      await w.beam.as.query(sales.ordersChange.work, {
        orderId,
        today: day(0),
      }),
    );
  });

  it("works for an order that was made before all of this", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    // Fields that came with this part are not there on it.
    await w.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("salesOrderJobs").collect())
        expect(row).not.toHaveProperty("over");
      const order = (await ctx.db.get(orderId))!;
      expect(order).not.toHaveProperty("change");
      expect(order).not.toHaveProperty("closed");
      expect(order).not.toHaveProperty("asksLowPrice");
    });
    await w.start(orderId, await only(w, orderId, 3_000, D20));
    expect((await w.changed(orderId)).questions).toMatchObject([
      { kind: "DAY" },
    ]);
  });
});
