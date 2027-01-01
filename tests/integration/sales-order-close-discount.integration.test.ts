/**
 * The rest of an order with a discount in baht is closed. They pay for one
 * what was agreed, so the discount gets smaller with the number.
 */
import { describe, expect, it } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as loads from "../../convex/stock/loads";
import { expectDenied } from "../fixtures/domain-results";
import { runningWorld, type RunningWorld } from "../fixtures/order-running";
import { day, ordered, pieces } from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

type OrderId = Id<"salesOrders">;
type Discount = Doc<"salesQuotationLines">["discount"];
/** The commands of the running world say themselves who may. */
const done = <T extends { readonly ok: boolean }>(answer: T) => {
  expect(answer).toMatchObject({ ok: true });
  return answer;
};
const off = (value: number) => ({ kind: "AMOUNT", value }) as const;

/** An accepted quotation as a running order; nothing in it is asked. */
async function agreed(
  w: RunningWorld,
  items: readonly {
    readonly product: Id<"finishedGoodsProducts">;
    readonly amount: number;
    readonly each: number;
    readonly discount?: Discount;
  }[],
  discount?: ReturnType<typeof off>,
): Promise<OrderId> {
  const quotation = await w.accepted(
    items.map(({ product, amount, each }) => ({
      productId: product,
      text: product === w.tray ? "Tray insert" : "Shipping box",
      amount,
      eachSatang: each,
      costE4: 10_000,
    })),
    { terms: { deliveryOn: day(15) }, ...(discount ? { discount } : {}) },
  );
  // The discounts of its lines, as the Price setter gives them.
  await w.world.t.run(async (ctx) => {
    for (const line of await ctx.db.query("salesQuotationLines").collect()) {
      const item = items.find(({ product }) => product === line.productId);
      if (item?.discount)
        await ctx.db.patch(line._id, { discount: item.discount });
    }
  });
  const { orderId } = await w.fromQuotation(quotation);
  expect((await w.read(orderId)).questions).toEqual([]);
  expect(done(await w.confirm(orderId))).toMatchObject({
    status: "RUNNING",
  });
  return orderId;
}
/** 10,000 at 10.00 with 50,000 baht off: 5.00 for one. */
const boxes = (w: RunningWorld, discount: Discount = off(5_000_000)) =>
  agreed(w, [{ product: w.box, amount: 10_000, each: 1_000, discount }]);
const packed = async (w: RunningWorld, number: string, pallets: number) => {
  const all = [];
  for (let i = 0; i < pallets; i += 1) all.push(await w.pack(number, 1_000));
  return all;
};

const offerOf = (order: Awaited<ReturnType<RunningWorld["read"]>>) => {
  const { lines, money, discount } = order.offer!;
  return {
    each: lines.map(({ paysSatang }) => paysSatang),
    off: lines.map(({ price }) => price?.discount?.value),
    whole: discount?.value,
    net: money.netSatang,
    asked: order.questions.map(({ kind }) => kind),
  };
};
const paid = async (w: RunningWorld, orderId: OrderId) =>
  offerOf(await w.read(orderId));
const changedTo = async (w: RunningWorld, orderId: OrderId) =>
  offerOf(await w.changed(orderId));
const numbered = async (w: RunningWorld, orderId: OrderId, amount: number) =>
  (await w.asAgreed(orderId)).map((line) => ({
    ...line,
    quantity: pieces(amount),
    deliveries: line.deliveries.map((one) => ({
      ...one,
      quantity: pieces(amount),
    })),
  }));
const giveUp = async (w: RunningWorld, orderId: OrderId) =>
  ordered(
    await w.nok.as.mutation(sales.ordersChange.giveUp, await w.at(orderId)),
  );
/** They order boxes again, in a new order. */
const again = async (w: RunningWorld, amount: number) => {
  const { orderId } = ordered(
    await w.nok.as.mutation(sales.orders.create, {
      requestId: w.requestId(),
      customerId: w.customerId,
      lines: [w.line(w.box, amount)],
    }),
  );
  return await paid(w, orderId);
};
const KEEP = [{ line: 1, here: 1_000, made: "KEEP" as const }];

describe("a discount in baht on an item whose rest is closed", () => {
  it("gets smaller with the number: they pay for one as agreed", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    expect(await paid(w, orderId)).toMatchObject({
      each: [500],
      net: 5_000_000,
    });
    await packed(w, "SO-0001-1", 1);
    expect(await w.close(orderId, KEEP)).toMatchObject({ status: "RUNNING" });
    expect(await paid(w, orderId)).toEqual({
      each: [500],
      off: [500_000],
      whole: undefined,
      net: 500_000,
      asked: [],
    });
    // The version they agreed to first stays as it was.
    const first = allowed(
      await w.nok.as.query(sales.ordersReads.get, { orderId, versionNo: 1 }),
    )!;
    expect(offerOf(first)).toMatchObject({ off: [5_000_000], net: 5_000_000 });
  });

  it.each([
    [{ kind: "PERCENT", value: 1_234 } as const, 877],
    [{ kind: "EACH", value: 650 } as const, 650],
  ])("stays as it is when it is %o", async (discount, each) => {
    const w = await runningWorld();
    const orderId = await boxes(w, discount);
    await packed(w, "SO-0001-1", 1);
    done(await w.close(orderId, KEEP));
    expect(await paid(w, orderId)).toMatchObject({
      each: [each],
      off: [discount.value],
    });
  });

  it("is counted from the first number when it is closed twice", async () => {
    const w = await runningWorld();
    // From the 2,000,002 of the first time it would be 500,001.
    const orderId = await boxes(w, off(5_000_004));
    const [one] = await packed(w, "SO-0001-1", 4);
    await w.send(one!);
    done(await w.close(orderId, [{ line: 1, here: 3_000, made: "KEEP" }]));
    expect(await paid(w, orderId)).toMatchObject({
      off: [2_000_002],
      net: 1_999_998,
    });
    done(await w.close(orderId, [{ line: 1, here: 3_000, made: "FREE" }]));
    expect(await paid(w, orderId)).toMatchObject({
      off: [500_000],
      net: 500_000,
    });
  });

  it("is right when the order runs again because a truck came back", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const [one, two] = await packed(w, "SO-0001-1", 2);
    await w.send(one!);
    const { shipmentId } = await w.send(two!);
    expect(await w.close(orderId, [{ line: 1, here: 0 }])).toMatchObject({
      status: "CLOSED",
    });
    const closed = await paid(w, orderId);
    expect(closed).toMatchObject({ off: [1_000_000], net: 1_000_000 });
    await w.floor(loads.takeBack, { shipmentId });
    await w.told();
    expect((await w.read(orderId)).status).toBe("RUNNING");
    expect(await paid(w, orderId)).toEqual(closed);
    // It is still on the list of that truck.
    await w.floor(loads.takeOff, { shipmentId, palletIds: [two!] });
    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "FREE" }]),
    ).toMatchObject({ status: "CLOSED" });
    expect(await paid(w, orderId)).toMatchObject({
      off: [500_000],
      net: 500_000,
    });
  });

  it("never takes off more than the item costs", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w, off(15_000_000));
    await packed(w, "SO-0001-1", 1);
    done(await w.close(orderId, KEEP));
    expect(await paid(w, orderId)).toMatchObject({ each: [0], net: 0 });
  });
});

describe("a discount in baht on the whole order", () => {
  /** 50,000.00 of boxes after their own discount, and 10,000.00 of trays. */
  const both = (w: RunningWorld) =>
    agreed(
      w,
      [
        {
          product: w.box,
          amount: 10_000,
          each: 1_000,
          discount: off(5_000_000),
        },
        { product: w.tray, amount: 4_000, each: 250 },
      ],
      off(600_000),
    );

  it("gets smaller by what is left of the sums of the items", async () => {
    const w = await runningWorld();
    const orderId = await both(w);
    expect(await paid(w, orderId)).toMatchObject({ net: 5_400_000 });
    await packed(w, "SO-0001-1", 1);
    done(await w.close(orderId, KEEP));
    // 15,000.00 of 60,000.00 stays, so a quarter of it goes off.
    expect(await paid(w, orderId)).toMatchObject({
      off: [500_000, undefined],
      whole: 150_000,
      net: 1_350_000,
      asked: [],
    });
  });

  it("is right when nothing stays of an item", async () => {
    const w = await runningWorld();
    const orderId = await both(w);
    done(await w.close(orderId, [{ line: 2, here: 0 }]));
    expect(await paid(w, orderId)).toMatchObject({
      off: [5_000_000],
      whole: 500_000,
      net: 4_500_000,
    });
  });

  it("is counted from the first sum when it is closed twice", async () => {
    const w = await runningWorld();
    const orderId = await agreed(
      w,
      [{ product: w.box, amount: 10_000, each: 1_000 }],
      off(5_000_004),
    );
    const [one] = await packed(w, "SO-0001-1", 4);
    await w.send(one!);
    done(await w.close(orderId, [{ line: 1, here: 3_000, made: "KEEP" }]));
    expect(await paid(w, orderId)).toMatchObject({ whole: 2_000_002 });
    done(await w.close(orderId, [{ line: 1, here: 3_000, made: "FREE" }]));
    expect(await paid(w, orderId)).toMatchObject({
      whole: 500_000,
      net: 500_000,
    });
  });

  it("stays as it is in a change that changes no item, and is asked else", async () => {
    const w = await runningWorld();
    const orderId = await both(w);
    await packed(w, "SO-0001-1", 1);
    done(await w.close(orderId, KEEP));
    await w.start(orderId, await w.asAgreed(orderId), { poNumber: "PO-2" });
    expect(await changedTo(w, orderId)).toMatchObject({
      whole: 150_000,
      net: 1_350_000,
      asked: [],
    });
    await giveUp(w, orderId);
    const [box] = await w.asAgreed(orderId);
    const [, tray] = await numbered(w, orderId, 5_000);
    await w.start(orderId, [box!, tray!]);
    expect((await changedTo(w, orderId)).asked).toEqual(["DISCOUNT"]);
  });
});

describe("what the price was made for, after the rest was closed", () => {
  const closed = async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    await packed(w, "SO-0001-1", 1);
    done(await w.close(orderId, KEEP));
    return { w, orderId };
  };
  const FULL = { each: [500], off: [5_000_000], net: 5_000_000, asked: [] };
  const LESS = { each: [500], off: [500_000], net: 500_000, asked: [] };

  it("is found by a later order", async () => {
    const { w } = await closed();
    expect(await again(w, 10_000)).toMatchObject(FULL);
    // The price of 10,000 is not one for the 1,000 that were left.
    for (const amount of [500, 1_000, 2_000])
      expect(await again(w, amount)).toMatchObject({
        off: [undefined],
        asked: ["PRICE_NEEDED"],
      });
  });

  it("is found by a change of this order, and by one after that", async () => {
    const { w, orderId } = await closed();
    for (const round of [1, 2]) {
      // Nothing but the number of their paper is another one.
      await w.start(orderId, await w.asAgreed(orderId), {
        poNumber: `PO-${round}`,
      });
      expect(await changedTo(w, orderId)).toMatchObject(LESS);
      expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
      expect(await paid(w, orderId)).toMatchObject(LESS);
    }
    expect(await again(w, 10_000)).toMatchObject(FULL);

    await w.start(orderId, await numbered(w, orderId, 2_000));
    expect(await changedTo(w, orderId)).toMatchObject({
      off: [undefined],
      asked: ["PRICE_NEEDED"],
    });
    // Typed again in the same change, back to each of the two numbers.
    for (const [amount, answer] of [
      [1_000, LESS],
      [10_000, FULL],
    ] as const) {
      const { revision } = await w.read(orderId);
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          requestId: w.requestId(),
          orderId,
          expectedRevision: revision,
          poNumber: "PO-2",
          lines: await numbered(w, orderId, amount),
        }),
      );
      expect(await changedTo(w, orderId)).toMatchObject(answer);
    }
    expect(await w.confirm(orderId)).toMatchObject({ status: "RUNNING" });
    expect(await paid(w, orderId)).toMatchObject(FULL);
    // Closed again, it is the same small one.
    done(await w.close(orderId, KEEP));
    expect(await paid(w, orderId)).toMatchObject(LESS);
  });
});

describe("the low-price rule when the rest is closed", () => {
  it("does not stop it, and asks at the next change of the number", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    // A tool of 4,000 baht, paid once: fine for 10,000 and too much for 1,000.
    await w.world.t.run(async (ctx) => {
      const extras = [
        { name: "Tool", amountE4: 40_000_000, per: "ONCE" as const },
      ];
      for (const { _id } of await ctx.db.query("salesOrderCosts").collect())
        await ctx.db.patch(_id, { extras });
      // Another number has the cost that the quotation says for it.
      for (const { _id } of await ctx.db.query("salesLineCosts").collect())
        await ctx.db.patch(_id, { extras });
    });
    await packed(w, "SO-0001-1", 1);
    const profit = async () => (await w.read(orderId, w.korn.as)).profit!;
    expect(await profit()).toMatchObject({ under: false });
    expect(await w.close(orderId, KEEP)).toMatchObject({ status: "RUNNING" });
    // Who sees profit sees it there. Nobody is asked.
    expect(await profit()).toMatchObject({ under: true, profitSatang: 0 });
    const order = await w.read(orderId, w.korn.as);
    expect([order.questions, order.open]).toEqual([[], []]);

    await w.start(orderId, await w.asAgreed(orderId), { poNumber: "PO-2" });
    expect((await w.changed(orderId, w.korn.as)).questions).toEqual([]);
    await giveUp(w, orderId);
    await w.start(orderId, await numbered(w, orderId, 1_100));
    const [question] = (await w.changed(orderId, w.fah.as)).questions;
    ordered(
      await w.fah.as.mutation(sales.ordersQuestions.answer, {
        ...w.on({ orderId }),
        key: question!.key,
        expectedRevision: question!.revision,
        choice: "OTHER",
        eachSatang: 500,
      }),
    );
    expect(
      (await w.changed(orderId, w.korn.as)).questions.map(({ kind }) => kind),
    ).toContain("LOW_PRICE");
  });
});

describe("the sum that is shown before the last tap", () => {
  type Chosen = Parameters<RunningWorld["close"]>[1];
  const shown = async (w: RunningWorld, orderId: OrderId, lines: Chosen) =>
    allowed(
      await w.nok.as.query(sales.ordersClose.moneyAfter, { orderId, lines }),
    );

  it("is the one that is saved, for each way", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const [one] = await packed(w, "SO-0001-1", 3);
    await w.send(one!);
    const way = (made: "KEEP" | "FREE") => [{ line: 1, here: 2_000, made }];
    expect(await shown(w, orderId, way("FREE"))).toMatchObject({
      netSatang: 500_000,
      vatSatang: 35_000,
      totalSatang: 535_000,
    });
    const before = await shown(w, orderId, way("KEEP"));
    expect(before).toMatchObject({ netSatang: 1_500_000 });
    // Reading it changed nothing.
    expect(await paid(w, orderId)).toMatchObject({ net: 5_000_000 });
    done(await w.close(orderId, way("KEEP")));
    expect((await w.read(orderId)).offer!.money).toEqual(before);
  });

  it("is nothing when nothing stays, and missing when it is not possible", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    expect(await shown(w, orderId, [{ line: 1, here: 0 }])).toMatchObject({
      netSatang: 0,
      totalSatang: 0,
    });
    await packed(w, "SO-0001-1", 1);
    for (const lines of [
      [{ line: 1, here: 0 }],
      [{ line: 1, here: 1_000 }],
      [{ line: 9, here: 0 }],
    ])
      expect(await shown(w, orderId, lines)).toBeNull();
    // As it is now, while nobody chose anything.
    expect(await shown(w, orderId, [])).toMatchObject({ netSatang: 5_000_000 });
    await w.start(orderId, await w.asAgreed(orderId), { poNumber: "PO-2" });
    expect(await shown(w, orderId, KEEP)).toBeNull();
  });

  it("is for who closes it, and never for the Planner", async () => {
    const w = await runningWorld();
    const orderId = await boxes(w);
    const args = { orderId, lines: [{ line: 1, here: 0 }] };
    for (const as of [w.krit.as, w.beam.as])
      expectDenied(await as.query(sales.ordersClose.moneyAfter, args));
    expect(
      allowed(await w.other.query(sales.ordersClose.moneyAfter, args)),
    ).toBeNull();
    // What everybody gets still has no money in it.
    expect(JSON.stringify(await w.rest(orderId, w.krit.as))).not.toMatch(
      /satang|bps/iu,
    );
  });
});
