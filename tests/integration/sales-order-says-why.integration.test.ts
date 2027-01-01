/**
 * What the order says besides its numbers: which item a question or a refusal
 * is about, that a deposit comes first, and that nothing of it was sent.
 */
import { describe, expect, it } from "vitest";

import { runningWorld } from "../fixtures/order-running";
import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Parameters<OrderWorld["read"]>[0];
const D15 = day(15);
const keysOf = (value: object | null | undefined) => Object.keys(value ?? {});

describe("the history of what was asked", () => {
  const asked = async (w: OrderWorld, orderId: OrderId, as = w.nok.as) =>
    allowed(await as.query(sales.ordersReads.history, { orderId }))
      .events.filter(({ kind }) => kind === "ASKED")
      .map(({ question, item }) => [question, item]);

  it("names the item when the question is about one", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(written)));
    const all = await asked(w, written.orderId);
    expect(all).toContainEqual(["PRICE_DIFFERS", "Mailer box"]);
    // Both items go on that day.
    const about = all.filter(([kind]) => kind !== "PRICE_DIFFERS");
    expect(about).toHaveLength(1);
    expect(about[0]![1]).toBeUndefined();
    // Nothing of a price for the Planner, not even the item.
    expect(await asked(w, written.orderId, w.krit.as)).toEqual(about);

    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.askNewPrice, {
        ...w.on(written),
        line: 2,
      }),
    );
    expect(await asked(w, written.orderId)).toContainEqual([
      "PRICE_NEEDED",
      "Label sticker",
    ]);
  });

  it("names none when it is about several", async () => {
    const w = await orderWorld();
    const line = (text: string) => ({
      ...{ kind: "TEXT" as const, text, unit: "ใบ" },
      ...{ quantity: pieces(100), theirSatang: 500, deliveries: [] },
    });
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [line("One"), line("Two")],
      }),
    );
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(order)));
    expect(await asked(w, order.orderId)).toEqual([
      ["PRICE_NEEDED", undefined],
    ]);
  });
});

describe("a change without an item that is made already", () => {
  const two = async (arrive?: "must") => {
    const w = await runningWorld(arrive);
    const orderId = await w.running([
      w.line(w.box, 3_000, { [D15]: 3_000 }),
      w.line(w.tray, 2_000),
    ]);
    const [box, tray] = await w.asAgreed(orderId);
    return { w, orderId, box: box!, tray: tray! };
  };

  it("is refused with the name of the item, as it is not in the list", async () => {
    const { w, orderId, tray } = await two();
    await w.pack("SO-0001-1", 1_000);
    expect(await w.start(orderId, [tray])).toEqual({
      ok: false,
      code: "LESS_THAN_PACKED",
      field: "lines",
      packed: 1_000,
      item: "Shipping box",
    });
  });

  it("says it too when they are packed while it is checked", async () => {
    const { w, orderId, tray } = await two();
    ordered({
      ok: true,
      value: await w.startAnswered(orderId, [tray]),
    } as never);
    await w.pack("SO-0001-1", 1_000);
    const refused = {
      code: "LESS_THAN_PACKED",
      field: "lines",
      item: "Shipping box",
    };
    expect(await w.work(orderId)).toMatchObject({ refused });
    expect(await w.confirm(orderId)).toMatchObject({ ok: false, ...refused });
  });

  it("says it of pieces that are sent later", async () => {
    const { w, orderId, box } = await two();
    await w.sendSome(orderId, 500, D15, { line: 2 });
    expect(await w.start(orderId, [box])).toMatchObject({
      code: "HAS_LATER_DAYS",
      field: "lines",
      item: "Tray insert",
    });
  });

  it("names none when the item is in the list", async () => {
    const { w, orderId, box, tray } = await two();
    await w.pack("SO-0001-1", 1_000);
    const refused = await w.start(orderId, [
      {
        ...box,
        quantity: pieces(500),
        deliveries: [{ no: 1, quantity: pieces(500), wantedOn: D15 }],
      },
      tray,
    ]);
    expect(refused).toMatchObject({ field: "lines.0.quantity" });
    expect(refused).not.toHaveProperty("item");
  });
});

describe("a deposit that comes first", () => {
  /** With a deposit of 30% in the quotation. */
  const quoted = async (
    w: Pick<OrderWorld, "product" | "accepted" | "fromQuotation">,
  ) => {
    const box = await w.product("RWS-DEP", "Deposit box");
    return w.fromQuotation(
      await w.accepted(
        [
          {
            ...{ productId: box, text: "Deposit box", amount: 3_000 },
            ...{ eachSatang: 2_074, costE4: 150_000 },
          },
        ],
        { terms: { depositBps: 3_000 } },
      ),
    );
  };

  it("is said before it is confirmed, and not when nothing waits for it", async () => {
    const w = await orderWorld();
    const { orderId } = await quoted(w);
    expect(await w.read(orderId)).toMatchObject({
      status: "CHECK",
      depositFirst: true,
    });
    expect(keysOf(await w.read(orderId, w.krit.as))).not.toContain(
      "depositFirst",
    );
    expect(ordered(await w.confirm({ orderId })).status).toBe("DEPOSIT");
    // Now the status says it.
    expect(await w.read(orderId)).not.toHaveProperty("depositFirst");
    expect((await w.read(orderId)).deposit).toMatchObject({
      needsYes: false,
      mayStart: true,
    });

    const other = await orderWorld();
    const written = await other.rayong();
    expect(await other.read(written.orderId)).not.toHaveProperty(
      "depositFirst",
    );
  });

  it("is said while the customer has to agree", async () => {
    const w = await orderWorld();
    const { orderId } = await quoted(w);
    const { lines } = await w.read(orderId);
    const [{ no, kind, productId, text, unit, quantity }] = lines as [
      (typeof lines)[number],
    ];
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(await w.read(orderId)),
        lines: [
          {
            ...{ no, kind, text, unit, quantity, theirSatang: 2_000 },
            ...(productId ? { productId } : {}),
            deliveries: [],
          },
        ],
      }),
    );
    ordered(
      await w.answer({ orderId }, w.fah.as, "price:1", { choice: "KEEP" }),
    );
    expect(ordered(await w.confirm({ orderId })).status).toBe("SENT");
    expect(await w.read(orderId)).toMatchObject({ depositFirst: true });
    const { revision } = await w.read(orderId);
    expect(
      ordered(
        await w.nok.as.mutation(sales.ordersConfirm.agree, {
          ...w.on({ orderId }),
          expectedRevision: revision,
          versionNo: 1,
        }),
      ).status,
    ).toBe("DEPOSIT");
  });

  it("is not said of a change, as it was for the start of the work", async () => {
    const w = await runningWorld();
    const { orderId } = await quoted(w);
    expect(await w.confirm(orderId)).toMatchObject({ status: "DEPOSIT" });
    ordered(
      await w.nok.as.mutation(
        sales.ordersConfirm.startAnyway,
        w.atOrder(await w.read(orderId)),
      ),
    );
    const [line] = await w.asAgreed(orderId);
    const started = await w.startAnswered(orderId, [
      { ...line!, quantity: pieces(3_500) },
    ]);
    expect(started).toMatchObject({ ok: true });
    const change = await w.changed(orderId);
    expect(change).toMatchObject({ status: "CHECK" });
    expect(change).not.toHaveProperty("depositFirst");
    expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
  });

  it("is said for one that is the way past the credit limit", async () => {
    const w = await orderWorld();
    const order = await w.bakery();
    const { orderId } = order;
    ordered(
      await w.answer(order, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 290,
      }),
    );
    expect(await w.read(orderId)).not.toHaveProperty("depositFirst");
    ordered(
      await w.answer(order, w.korn.as, "credit", {
        choice: "DEPOSIT",
        depositBps: 5_000,
      }),
    );
    expect(await w.read(orderId)).toMatchObject({ depositFirst: true });
    expect(ordered(await w.confirm(order)).status).toBe("DEPOSIT");

    // It needs a yes to start without it. Who asked for it starts it then.
    const waiting = async (as: typeof w.nok.as) =>
      allowed(await as.query(sales.ordersReads.waiting, {})).orders.map(
        (one) => one.orderId,
      );
    const deposit = async () => (await w.read(orderId)).deposit;
    expect(await deposit()).toMatchObject({ needsYes: true, mayStart: false });
    expect(await waiting(w.nok.as)).toEqual([]);
    ordered(
      await w.nok.as.mutation(sales.ordersDeposit.askLess, {
        ...w.atOrder(await w.read(orderId)),
        reason: "The rest on Friday",
      }),
    );
    expect(await waiting(w.korn.as)).toEqual([orderId]);
    const answered = ordered(
      await w.korn.as.mutation(sales.ordersDeposit.answerLess, {
        ...w.atOrder(await w.read(orderId)),
        yes: true,
      }),
    );
    expect(answered.status).toBe("DEPOSIT");
    expect(await w.jobs()).toEqual([]);
    expect(await deposit()).toMatchObject({ mayStart: true });
    expect(await waiting(w.korn.as)).toEqual([]);
    expect(await waiting(w.nok.as)).toEqual([orderId]);
  });
});

describe("an order that is closed", () => {
  const done = async (
    w: Awaited<ReturnType<typeof runningWorld>>,
    as = w.nok.as,
  ) =>
    allowed(
      await as.query(sales.ordersReads.list, { group: "DONE", pageSize: 9 }),
    ).orders[0]!;
  const owed = async (w: Awaited<ReturnType<typeof runningWorld>>) => {
    const limit = allowed(
      await w.korn.as.query(sales.creditLimits.get, {
        customerId: w.customerId,
      }),
    )!;
    return [limit.orders, limit.owedSatang];
  };

  it("has no sum when nothing of it was sent, and nobody owes it", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    // 1,000 at 5.00 with VAT.
    expect(await owed(w)).toEqual([1, 535_000]);
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      status: "CLOSED",
    });
    expect((await w.read(orderId)).closed).toMatchObject({
      because: "REST_CLOSED",
      empty: true,
    });
    const row = await done(w);
    expect(row).toMatchObject({ orderId, status: "CLOSED" });
    expect(row).not.toHaveProperty("totalSatang");
    expect(await owed(w)).toEqual([0, 0]);
  });

  it("has the sum of what was sent", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 1_000, { [D15]: 1_000 })]);
    await w.send(await w.pack("SO-0001-1", 400));
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      status: "CLOSED",
    });
    expect((await w.read(orderId)).closed).not.toHaveProperty("empty");
    expect(await done(w)).toMatchObject({ orderId, totalSatang: 214_000 });
  });
});
