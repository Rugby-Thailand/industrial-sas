import { describe, expect, it } from "vitest";

import { expectDenied } from "../fixtures/domain-results";
import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type Id = Awaited<ReturnType<OrderWorld["bakery"]>>["orderId"];
type Person = OrderWorld["nok"]["as"];

const question = async (w: OrderWorld, orderId: Id, key: string, as?: Person) =>
  (await w.read(orderId, as)).questions.find((one) => one.key === key);
/** Fah says 2.90: 186,180.00 with VAT. */
const priced = async (w: OrderWorld) => {
  const order = await w.bakery();
  ordered(
    await w.answer(order, w.fah.as, "price:1", {
      choice: "OTHER",
      eachSatang: 290,
    }),
  );
  return order;
};
const TODAY = day(0);
const events = async (w: OrderWorld, orderId: Id, as: Person = w.nok.as) =>
  allowed(await as.query(sales.ordersReads.history, { orderId })).events;

describe("the credit limit", () => {
  it("asks once the price is known, with the sums of the drawing", async () => {
    const w = await orderWorld();
    const order = await w.bakery();
    expect((await w.read(order.orderId)).questions).toMatchObject([
      { kind: "PRICE_NEEDED" },
    ]);
    ordered(
      await w.answer(order, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 290,
      }),
    );
    expect(await question(w, order.orderId, "credit")).toMatchObject({
      kind: "CREDIT",
      step: "APPROVE",
      state: "NEW",
      choices: ["DEPOSIT"],
      credit: {
        limitSatang: 20_000_000,
        owedSatang: 4_500_000,
        totalSatang: 18_618_000,
        overSatang: 3_118_000,
      },
    });
    expect(allowed(await w.confirm(order))).toMatchObject({
      code: "QUESTIONS_OPEN",
    });
    // Only the Price approver lets it go.
    for (const as of [w.nok.as, w.fah.as])
      expect(
        allowed(await w.answer(order, as, "credit", { choice: "ALLOW" })),
      ).toMatchObject({ code: "CHOICE_NOT_YOURS" });
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(order)));
    expect(
      allowed(await w.korn.as.query(sales.ordersReads.waiting, {})).orders,
    ).toMatchObject([
      { orderId: order.orderId, open: [{ step: "APPROVE", count: 1 }] },
    ]);
    ordered(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" }));
    expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
    expect(await w.jobs()).toHaveLength(2);
  });

  it("asks again when the order gets bigger, and not when it gets smaller", async () => {
    const w = await orderWorld();
    const order = await priced(w);
    ordered(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" }));
    const save = async (many: number) => {
      const now = await w.read(order.orderId);
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          ...w.atOrder(now),
          lines: [
            {
              ...order.lines[0]!,
              no: 1,
              quantity: pieces(many),
              deliveries: [],
              theirSatang: 290,
            },
          ],
        }),
      );
      ordered(await w.answer(order, w.fah.as, "price:1", { choice: "TAKE" }));
      return await question(w, order.orderId, "credit");
    };
    expect(await save(55_000)).toMatchObject({ state: "ANSWERED" });
    expect(await save(60_000)).toMatchObject({ state: "ANSWERED" });
    expect(await save(60_001)).toMatchObject({
      state: "NEW",
      credit: { totalSatang: 18_618_310 },
    });
    // Small enough: nothing to ask.
    expect(await save(40_000)).toBeUndefined();
  });

  it("counts every confirmed order, and nobody passes by two at once", async () => {
    const w = await orderWorld();
    const customerId = await w.customer("CAP", "Chonburi Auto Parts");
    await w.limit(customerId, 15_000);
    const typed = async () => {
      const order = ordered(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId,
          lines: [
            {
              kind: "TEXT",
              text: "Repair of pallets",
              unit: "งาน",
              quantity: pieces(1),
              theirSatang: 10_000,
              deliveries: [],
            },
          ],
        }),
      );
      ordered(await w.answer(order, w.fah.as, "price:1", { choice: "TAKE" }));
      return order;
    };
    // 107.00 each, and 150.00 is the limit: each alone is fine.
    const [one, two] = [await typed(), await typed()];
    expect((await w.read(two.orderId)).questions).toHaveLength(1);
    const answers = (await Promise.all([w.confirm(one), w.confirm(two)])).map(
      (answer) => allowed(answer),
    );
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    expect(answers.find(({ ok }) => !ok)).toMatchObject({
      code: "QUESTIONS_OPEN",
    });
    const second = answers[0]!.ok ? two : one;
    expect(await question(w, second.orderId, "credit")).toMatchObject({
      credit: { owedSatang: 10_700, overSatang: 6_400 },
    });
  });

  it("is set only by the Price approver, once, with its history", async () => {
    const w = await orderWorld();
    const { customerId } = await w.bakery();
    const { creditLimits } = sales;
    const get = async () =>
      allowed(await w.korn.as.query(creditLimits.get, { customerId }));
    expect(await get()).toMatchObject({
      limitSatang: 20_000_000,
      version: 1,
      owedSatang: 4_500_000,
      orders: 1,
      changes: [{ limitSatang: 20_000_000, by: "Korn" }],
    });
    for (const as of [w.nok.as, w.fah.as, w.krit.as, w.beam.as, w.admin]) {
      expectDenied(await as.query(creditLimits.get, { customerId }));
      expectDenied(
        await as.mutation(creditLimits.set, {
          requestId: w.requestId(),
          customerId,
          limitSatang: null,
          expectedVersion: 1,
        }),
      );
    }
    expect(
      allowed(await w.other.query(creditLimits.get, { customerId })),
    ).toBeNull();
    // Two at once: the second looks again. A second tap does nothing twice.
    const args = {
      requestId: w.requestId(),
      customerId,
      limitSatang: 30_000_000,
      expectedVersion: 1,
    };
    const first = allowed(await w.korn.as.mutation(creditLimits.set, args));
    expect(first).toMatchObject({ written: true, replayed: false });
    expect(
      allowed(await w.korn.as.mutation(creditLimits.set, args)),
    ).toMatchObject({ written: true, replayed: true });
    expect(await w.limit(customerId, 1, 1)).toMatchObject({
      written: false,
      error: { code: "VERSION_CONFLICT" },
    });
    expect(await w.limit(customerId, -1, 2)).toMatchObject({
      written: false,
      error: { field: "limitSatang" },
    });
    await w.limit(customerId, null, 2);
    expect(await get()).toMatchObject({
      limitSatang: null,
      version: 3,
      changes: [
        { limitSatang: null },
        { limitSatang: 30_000_000 },
        { limitSatang: 20_000_000 },
      ],
    });
  });

  it("lets an order go on when the limit is raised, and stops one when it is lowered", async () => {
    const w = await orderWorld();
    const order = await priced(w);
    expect(await question(w, order.orderId, "credit")).toBeDefined();
    await w.limit(order.customerId, 30_000_000, 1);
    expect(await question(w, order.orderId, "credit")).toBeUndefined();
    await w.limit(order.customerId, 10_000_000, 2);
    expect(await question(w, order.orderId, "credit")).toMatchObject({
      credit: { overSatang: 13_118_000 },
    });
  });

  it("refuses an answer to sums that are not true any more", async () => {
    const w = await orderWorld();
    const order = await priced(w);
    await w.owes(order.customerId, 1_000_000);
    expect(
      allowed(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" })),
    ).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await question(w, order.orderId, "credit")).toMatchObject({
      credit: { owedSatang: 5_500_000 },
    });
    ordered(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" }));
  });
});

describe("a low price in an order", () => {
  /** 3.90 for what costs 3.444: 11.7%, and 12% is the limit. */
  const low = async (w: OrderWorld) => {
    const written = await w.rayong();
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    await w.answer(written, w.nok.as, `day:${day(13)}`, { choice: "KEEP" });
    // The labels are the whole reason it is fine at 3.90, so they go.
    const now = await w.read(written.orderId);
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(now),
        lines: [written.lines[0]!],
      }),
    );
    ordered(
      await w.answer(written, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 390,
      }),
    );
    return written;
  };

  it("needs a yes, and Customer contact and the Planner are not told why", async () => {
    const w = await orderWorld();
    const { orderId } = await low(w);
    const forFah = await question(w, orderId, "lowPrice", w.fah.as);
    expect(forFah).toMatchObject({
      step: "APPROVE",
      state: "ASKED",
      asked: { by: "Fah" },
      own: true,
      choices: [],
    });
    expect(await question(w, orderId, "lowPrice", w.korn.as)).toMatchObject({
      choices: ["ALLOW", "REFUSE"],
    });
    for (const as of [w.nok.as, w.krit.as]) {
      const order = await w.read(orderId, as);
      expect(order.open).toEqual([{ step: "PRICE", count: 1 }]);
      expect(order.questions.map(({ kind }) => kind)).not.toContain(
        "LOW_PRICE",
      );
      expect(JSON.stringify(await events(w, orderId, as))).not.toContain(
        "LOW_PRICE",
      );
      expect(
        allowed(
          await as.mutation(sales.ordersQuestions.answer, {
            ...w.on({ orderId }),
            key: "lowPrice",
            expectedRevision: forFah!.revision,
            choice: "ALLOW",
          }),
        ),
      ).toEqual({ ok: false, code: "QUESTION_IS_GONE" });
    }
    expect((await w.read(orderId, w.korn.as)).open).toEqual([
      { step: "APPROVE", count: 1 },
    ]);
    expect(allowed(await w.confirm({ orderId }))).toMatchObject({
      code: "QUESTIONS_OPEN",
    });
    const before = await w.read(orderId);
    ordered(
      await w.korn.as.mutation(sales.ordersQuestions.answer, {
        ...w.on({ orderId }),
        key: "lowPrice",
        expectedRevision: forFah!.revision,
        choice: "ALLOW",
      }),
    );
    // Who confirms with the old page is told of Fah, not of an approver.
    expect(
      allowed(
        await w.nok.as.mutation(sales.ordersConfirm.confirm, {
          ...w.atOrder(before),
          expectedAnswers: before.answers,
          way: "LINE",
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT", changedBy: "Fah" });
    expect(ordered(await w.confirm({ orderId })).status).toBe("SENT");
  });

  it("gives the low items back to the Price setter after a no", async () => {
    const w = await orderWorld();
    const { orderId } = await low(w);
    const answerLow = async (more: object) => {
      const { revision } = (await question(w, orderId, "lowPrice", w.korn.as))!;
      return allowed(
        await w.korn.as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key: "lowPrice",
          expectedRevision: revision,
          choice: "REFUSE",
          ...more,
        }),
      );
    };
    expect(await answerLow({})).toMatchObject({
      code: "FIELD_INVALID",
      field: "words",
    });
    expect(await answerLow({ words: "Not under 4.00" })).toMatchObject({
      ok: true,
    });
    const order = await w.read(orderId);
    expect(order.questions.filter(({ state }) => state === "ASKED")).toEqual([
      expect.objectContaining({
        key: "price:1",
        kind: "PRICE_NEEDED",
        asked: expect.objectContaining({ by: "Fah" }) as unknown,
      }),
    ]);
    expect(JSON.stringify([order, await events(w, orderId)])).not.toContain(
      "Korn",
    );
    expect((await events(w, orderId, w.fah.as))[0]).toMatchObject({
      question: "LOW_PRICE",
      answer: { choice: "REFUSE" },
      text: "Not under 4.00",
      by: "Korn",
    });
    ordered(
      await w.answer({ orderId }, w.fah.as, "price:1", { choice: "TAKE" }),
    );
    // 4.00 is 13.9%.
    expect((await w.read(orderId, w.korn.as)).open).toEqual([]);
  });

  it("is asked again when a number changes, and its yes counts for the same", async () => {
    const w = await orderWorld();
    const { orderId, lines } = await low(w);
    const allow = async (as: Person) => {
      const { revision } = (await question(w, orderId, "lowPrice", w.korn.as))!;
      return allowed(
        await as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key: "lowPrice",
          expectedRevision: revision,
          choice: "ALLOW",
        }),
      );
    };
    expect(await allow(w.korn.as)).toMatchObject({ ok: true });
    const save = async (many: number) => {
      const deliveries = [{ no: 1, quantity: pieces(many), wantedOn: day(13) }];
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          ...w.atOrder(await w.read(orderId)),
          said: `for ${many}`,
          lines: [{ ...lines[0]!, quantity: pieces(many), deliveries }],
        }),
      );
      return (await question(w, orderId, "lowPrice", w.korn.as))?.state;
    };
    expect(await save(12_000)).toBe("ANSWERED");
    // Another number asks for the price first.
    expect(await save(12_500)).toBeUndefined();
    ordered(
      await w.answer({ orderId }, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 390,
      }),
    );
    expect((await question(w, orderId, "lowPrice", w.korn.as))?.state).toBe(
      "ASKED",
    );
  });

  it("is not for who made the price, unless nobody else may", async () => {
    const w = await orderWorld();
    const both = await w.member("Pim", "SALES_PRICE", "SALES_APPROVER");
    const { orderId } = await low(w);
    ordered(
      await w.answer({ orderId }, both.as, "price:1", {
        choice: "OTHER",
        eachSatang: 389,
      }),
    );
    const allow = async () => {
      const { revision } = (await question(w, orderId, "lowPrice", both.as))!;
      return allowed(
        await both.as.mutation(sales.ordersQuestions.answer, {
          ...w.on({ orderId }),
          key: "lowPrice",
          expectedRevision: revision,
          choice: "ALLOW",
        }),
      );
    };
    expect(await allow()).toMatchObject({ code: "OWN_LOW_PRICE" });
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "SUSPENDED" } as never),
    );
    expect(await allow()).toMatchObject({ ok: true });
  });

  it("does not ask for a price the customer accepted as it was quoted", async () => {
    const w = await orderWorld();
    const box = await w.product("RWS-LOW", "Low box");
    const item = {
      productId: box,
      text: "Low box",
      amount: 10_000,
      eachSatang: 390,
      costE4: 34_440,
    };
    // The limit was lower when it was quoted.
    const limit = async (lowPriceBps: number, expectedVersion: number) =>
      allowed(
        await w.korn.as.mutation(sales.settings.save, {
          requestId: w.requestId(),
          lowPriceBps,
          expectedVersion,
        }),
      );
    await limit(1_000, 0);
    const order = await w.fromQuotation(await w.accepted([item]));
    await limit(1_200, 1);
    const now = await w.read(order.orderId, w.korn.as);
    expect(now).toMatchObject({ questions: [], profit: { under: true } });
    // One more item, and it is another order.
    const line = now.lines[0]!;
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(now),
        lines: [
          {
            no: 1,
            kind: line.kind,
            productId: box,
            text: line.text,
            unit: line.unit,
            quantity: pieces(10_001),
            deliveries: [],
          },
        ],
      }),
    );
    expect((await w.read(order.orderId, w.korn.as)).questions).toMatchObject([
      { kind: "LOW_PRICE", asked: { by: "Nok" } },
    ]);
    // Back to what was quoted.
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(await w.read(order.orderId)),
        lines: [
          {
            no: 1,
            kind: line.kind,
            productId: box,
            text: line.text,
            unit: line.unit,
            quantity: { units: 100_000, scale: 1 },
            deliveries: [],
          },
        ],
      }),
    );
    expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
  });
});

describe("the deposit", () => {
  const waiting = async (w: OrderWorld, by: "contact" | "approver") => {
    const order = await priced(w);
    ordered(
      await w.answer(
        order,
        by === "contact" ? w.nok.as : w.korn.as,
        "credit",
        by === "contact"
          ? { choice: "DEPOSIT" }
          : { choice: "DEPOSIT", depositBps: 5_000 },
      ),
    );
    const done = ordered(await w.confirm(order));
    expect(done.status).toBe("DEPOSIT");
    expect(await w.jobs()).toHaveLength(0);
    return order;
  };
  const came = async (
    w: OrderWorld,
    orderId: Id,
    amountSatang: number,
    more: object = {},
  ) =>
    allowed(
      await w.nok.as.mutation(sales.ordersDeposit.came, {
        ...w.atOrder(await w.read(orderId)),
        amountSatang,
        on: TODAY,
        way: "TRANSFER",
        ...more,
      }),
    );
  const start = async (w: OrderWorld, orderId: Id) =>
    allowed(
      await w.nok.as.mutation(
        sales.ordersConfirm.startAnyway,
        w.atOrder(await w.read(orderId)),
      ),
    );

  it("makes the jobs when 55,854.00 came, and not before", async () => {
    const w = await orderWorld();
    const { orderId } = await waiting(w, "contact");
    expect(await w.read(orderId)).toMatchObject({
      status: "DEPOSIT",
      agreement: "NOT_NEEDED",
      open: [],
      deposit: { dueSatang: 5_585_400, cameSatang: 0, needsYes: true },
      offer: { terms: { depositBps: 3_000 } },
    });
    // The Planner sees that it waits, and no number.
    const planner = await w.read(orderId, w.krit.as);
    expect(planner.status).toBe("DEPOSIT");
    expect(planner).not.toHaveProperty("deposit");
    const args = {
      ...w.atOrder(await w.read(orderId)),
      amountSatang: 5_585_400,
      on: TODAY,
      way: "TRANSFER" as const,
      note: "KBank",
    };
    const as = w.nok.as;
    expect(
      ordered(await as.mutation(sales.ordersDeposit.came, args)).status,
    ).toBe("RUNNING");
    expect(
      ordered(await as.mutation(sales.ordersDeposit.came, args)),
    ).toMatchObject({ status: "RUNNING", replayed: true });
    expect(await w.jobs()).toHaveLength(2);
    expect(await w.read(orderId)).toMatchObject({
      deposit: {
        complete: true,
        came: [
          { amountSatang: 5_585_400, on: TODAY, note: "KBank", by: "Nok" },
        ],
      },
    });
    expect(JSON.stringify(await events(w, orderId, w.krit.as))).not.toContain(
      "DEPOSIT_CAME",
    );
  });

  it("starts with less only after the approver's yes", async () => {
    const w = await orderWorld();
    const { orderId } = await waiting(w, "approver");
    // Half of 186,180.00.
    expect((await w.read(orderId)).deposit?.dueSatang).toBe(9_309_000);
    expect(await start(w, orderId)).toMatchObject({
      code: "DEPOSIT_NEEDS_YES",
    });
    expect(await came(w, orderId, 4_000_000)).toMatchObject({
      status: "DEPOSIT",
    });
    const ask = async () =>
      allowed(
        await w.nok.as.mutation(sales.ordersDeposit.askLess, {
          ...w.atOrder(await w.read(orderId)),
          reason: "The rest on Friday",
        }),
      );
    expect(await ask()).toMatchObject({ ok: true });
    expect(await ask()).toMatchObject({ code: "STEP_IS_OVER" });
    expect((await w.read(orderId, w.korn.as)).actions).toEqual(["answerLess"]);
    const answer = async (yes: boolean) =>
      allowed(
        await w.korn.as.mutation(sales.ordersDeposit.answerLess, {
          ...w.atOrder(await w.read(orderId)),
          yes,
          ...(yes ? {} : { words: "All of it" }),
        }),
      );
    expect(await answer(false)).toMatchObject({ ok: true });
    expect(await start(w, orderId)).toMatchObject({
      code: "DEPOSIT_NEEDS_YES",
    });
    ordered({ ok: true, value: await ask() } as never);
    expect(await answer(true)).toMatchObject({ ok: true });
    expect(
      allowed(await w.nok.as.query(sales.ordersReads.waiting, {})).orders,
    ).toHaveLength(1);
    expect(await start(w, orderId)).toMatchObject({ status: "RUNNING" });
    expect(await w.jobs()).toHaveLength(2);
    expect((await events(w, orderId)).map(({ kind }) => kind)).toContain(
      "STARTED_BEFORE_DEPOSIT",
    );
    // The rest can still be written down.
    expect(await came(w, orderId, 5_309_000)).toMatchObject({
      status: "RUNNING",
    });
    expect((await w.read(orderId)).deposit?.complete).toBe(true);
  });

  it("of the quotation may be waited for or not, and that is written down", async () => {
    const w = await orderWorld();
    const box = await w.product("RWS-DEP", "Deposit box");
    const order = await w.fromQuotation(
      await w.accepted(
        [
          {
            productId: box,
            text: "Deposit box",
            amount: 3_000,
            eachSatang: 2_074,
            costE4: 150_000,
          },
        ],
        { terms: { depositBps: 3_000 } },
      ),
    );
    expect(ordered(await w.confirm(order)).status).toBe("DEPOSIT");
    expect((await w.read(order.orderId)).deposit).toMatchObject({
      dueSatang: 1_997_262,
      needsYes: false,
    });
    expect(await start(w, order.orderId)).toMatchObject({ status: "RUNNING" });
    expect((await events(w, order.orderId)).map(({ kind }) => kind)).toEqual([
      "JOBS_MADE",
      "STARTED_BEFORE_DEPOSIT",
      "CONFIRMED",
      "CREATED",
    ]);
  });

  it("can be corrected, and refuses what cannot be", async () => {
    const w = await orderWorld();
    const { orderId } = await waiting(w, "contact");
    for (const [amount, more, field] of [
      [0, {}, "amountSatang"],
      [18_618_001, {}, "amountSatang"],
      [100, { on: day(1) }, "on"],
      [100, { on: "2570-01-01" }, "on"],
    ] as const)
      expect(await came(w, orderId, amount, more)).toMatchObject({
        code: "FIELD_INVALID",
        field,
      });
    await came(w, orderId, 5_585_399);
    const [row] = (await w.read(orderId)).deposit!.came;
    const back = async () =>
      allowed(
        await w.nok.as.mutation(sales.ordersDeposit.takeBack, {
          ...w.atOrder(await w.read(orderId)),
          depositId: row!.depositId,
        }),
      );
    expect(await back()).toMatchObject({ status: "DEPOSIT" });
    expect(await back()).toMatchObject({ code: "STEP_IS_OVER" });
    expect((await w.read(orderId)).deposit).toMatchObject({
      cameSatang: 0,
      came: [{ takenBack: { by: "Nok" } }],
    });
  });

  it("goes back to the check when they do not want to pay it", async () => {
    const w = await orderWorld();
    const { orderId } = await waiting(w, "contact");
    await came(w, orderId, 100);
    const refused = ordered(
      await w.nok.as.mutation(sales.ordersConfirm.refuseOrder, {
        ...w.atOrder(await w.read(orderId)),
        versionNo: 1,
      }),
    );
    expect(refused).toMatchObject({ status: "CHECK", versionNo: 2 });
    expect(await question(w, orderId, "credit")).toMatchObject({
      state: "NEW",
    });
    expect(
      allowed(
        await w.nok.as.mutation(
          sales.orders.drop,
          w.atOrder(await w.read(orderId)),
        ),
      ),
    ).toMatchObject({ code: "DEPOSIT_CAME" });
    ordered(
      await w.answer({ orderId }, w.korn.as, "credit", { choice: "ALLOW" }),
    );
    expect(ordered(await w.confirm({ orderId })).status).toBe("RUNNING");
  });

  it("refuses the second of two people, and says who was first", async () => {
    const w = await orderWorld();
    const { orderId } = await waiting(w, "contact");
    const old = await w.read(orderId);
    await came(w, orderId, 1_000);
    expect(
      allowed(
        await w.nok.as.mutation(sales.ordersDeposit.came, {
          ...w.atOrder(old),
          amountSatang: 5_585_400,
          on: TODAY,
          way: "CASH",
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT", changedBy: "Nok" });
    expect(await w.jobs()).toHaveLength(0);
    expectDenied(
      await w.krit.as.mutation(sales.ordersDeposit.came, {
        ...w.atOrder(old),
        amountSatang: 1,
        on: TODAY,
        way: "CASH",
      }),
    );
  });
});

it("rejects an old credit approval after the question disappears and comes back", async () => {
  const w = await orderWorld();
  const order = await priced(w);
  const { orderId } = order;
  const old = await question(w, orderId, "credit", w.korn.as);
  ordered(
    await w.nok.as.mutation(sales.orders.save, {
      ...w.atOrder(await w.read(orderId)),
      lines: [
        {
          ...order.lines[0]!,
          no: 1,
          quantity: pieces(70000),
          deliveries: [],
          theirSatang: 290,
        },
      ],
    }),
  );
  expect(await question(w, orderId, "credit")).toBeUndefined();
  ordered(await w.answer(order, w.fah.as, "price:1", { choice: "TAKE" }));
  const next = await question(w, orderId, "credit", w.korn.as);
  expect(next!.credit!.overSatang).toBeGreaterThan(old!.credit!.overSatang);
  expect(
    allowed(
      await w.korn.as.mutation(sales.ordersQuestions.answer, {
        ...w.on(order),
        key: "credit",
        expectedRevision: old!.revision,
        choice: "ALLOW",
      }),
    ),
  ).toMatchObject({ code: "VERSION_CONFLICT" });
  expect(next!.revision).toBeGreaterThan(old!.revision);
});

it("requires a fresh approval for the same deposit on a new version", async () => {
  const w = await orderWorld();
  const order = await priced(w);
  const { orderId } = order;
  const at = async () => w.atOrder(await w.read(orderId));
  const wait = async () => {
    ordered(await w.answer(order, w.nok.as, "credit", { choice: "DEPOSIT" }));
    expect(ordered(await w.confirm(order)).status).toBe("DEPOSIT");
  };
  await wait();
  ordered(await w.nok.as.mutation(sales.ordersDeposit.askLess, await at()));
  ordered(
    await w.korn.as.mutation(sales.ordersDeposit.answerLess, {
      ...(await at()),
      yes: true,
    }),
  );
  expect((await w.read(orderId)).deposit?.mayStart).toBe(true);
  ordered(
    await w.nok.as.mutation(sales.ordersConfirm.refuseOrder, {
      ...(await at()),
      versionNo: 1,
      name: "Malee",
    }),
  );
  await wait();
  expect((await w.read(orderId)).deposit?.mayStart).toBe(false);
  expect(
    allowed(
      await w.nok.as.mutation(sales.ordersConfirm.startAnyway, await at()),
    ),
  ).toMatchObject({ code: "DEPOSIT_NEEDS_YES" });
});
