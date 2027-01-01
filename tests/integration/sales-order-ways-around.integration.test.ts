/** What the second look at the rights found: ways around a yes in an order. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as creditLimits from "../../convex/sales/creditLimits";
import * as stockJobs from "../../convex/stock/jobs";
import { countedReads } from "../fixtures/counted-reads";
import { runningWorld } from "../fixtures/order-running";
import { orderStockWorld } from "../fixtures/order-stock";
import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

/** Every world of orders has these; they confirm each in their own way. */
type World = Omit<OrderWorld, "confirm" | "at">;
type Person = World["nok"]["as"];
type OrderId = Id<"salesOrders">;
type ProductId = Id<"finishedGoodsProducts">;
interface Typed {
  readonly no?: number;
  readonly kind: "PRODUCT" | "TEXT";
  readonly productId?: ProductId;
  readonly text: string;
  readonly unit: string;
  readonly amount: number;
}

/** The change when there is one, else the order. */
async function now(w: World, orderId: OrderId, as: Person = w.korn.as) {
  const order = await w.read(orderId, as);
  return order.change
    ? allowed(
        await as.query(sales.ordersReads.get, {
          orderId,
          versionNo: order.change.versionNo,
        }),
      )!
    : order;
}
const asked = async (w: World, orderId: OrderId, as: Person = w.korn.as) =>
  (await now(w, orderId, as)).questions.flatMap(({ kind, state }) =>
    state === "ANSWERED" ? [] : [kind],
  );
const question = async (w: World, orderId: OrderId, key: string, as?: Person) =>
  (await now(w, orderId, as)).questions.find((one) => one.key === key);
async function say(
  w: World,
  orderId: OrderId,
  as: Person,
  key: string,
  values: {
    readonly choice: "KEEP" | "TAKE" | "OTHER" | "ALLOW" | "REFUSE";
    readonly eachSatang?: number;
    readonly words?: string;
  },
) {
  const { revision } = (await question(w, orderId, key, as))!;
  return await as.mutation(sales.ordersQuestions.answer, {
    ...w.on({ orderId }),
    key,
    expectedRevision: revision,
    ...values,
  });
}
const typed = (items: readonly Typed[]) =>
  items.map(({ amount, ...item }) => ({
    ...item,
    quantity: pieces(amount),
    deliveries: [],
  }));
const save = async (w: World, orderId: OrderId, items: readonly Typed[]) =>
  ordered(
    await w.nok.as.mutation(sales.orders.save, {
      ...w.atOrder(await w.read(orderId)),
      lines: typed(items),
    }),
  );
const create = async (w: World, items: readonly Typed[]) =>
  ordered(
    await w.nok.as.mutation(sales.orders.create, {
      requestId: w.requestId(),
      customerId: w.customerId,
      lines: typed(items),
    }),
  ).orderId;
const change = async (w: World, orderId: OrderId, items: readonly Typed[]) =>
  expect(
    allowed(
      await w.nok.as.mutation(sales.ordersChange.start, {
        ...w.atOrder(await w.read(orderId)),
        lines: typed(items),
      }),
    ),
  ).toMatchObject({ ok: true });
const confirm = async (w: World, orderId: OrderId) => {
  const { revision, answers } = await w.read(orderId);
  return allowed(
    await w.nok.as.mutation(sales.ordersConfirm.confirm, {
      ...w.atOrder({ orderId, revision, answers }),
      expectedAnswers: answers,
      way: "LINE",
    }),
  );
};

const MAILER = { text: "Mailer box", unit: "ใบ" } as const;
/** 10,000 boxes at 5.00, accepted. Each costs 3.00, so 40% is left. */
async function quotedBox(w: World) {
  const box = await w.product("RWS-BOX", "Mailer box");
  const quotation = await w.accepted([
    {
      productId: box,
      text: MAILER.text,
      amount: 10_000,
      eachSatang: 500,
      costE4: 30_000,
    },
  ]);
  const { orderId } = await w.fromQuotation(quotation);
  const item = (amount = 10_000): Typed => ({
    ...MAILER,
    no: 1,
    kind: "PRODUCT",
    productId: box,
    amount,
  });
  return { box, orderId, item };
}
/** The same one, running. */
async function runningBox(w: World) {
  const quoted = await quotedBox(w);
  expect(await confirm(w, quoted.orderId)).toMatchObject({ ok: true });
  return quoted;
}

describe("1. An item with a known cost under another word or unit", () => {
  const other = { kind: "TEXT", amount: 10_000, unit: "ใบ" } as const;
  const OTHERS: Record<string, (item: Typed) => Typed> = {
    "another word": () => ({ ...other, text: "Mailer box, new" }),
    "another unit": (item) => ({ ...item, unit: "กล่อง" }),
  };

  it.each(Object.keys(OTHERS))(
    "needs a yes when it comes back under %s",
    async (name) => {
      const w = await orderWorld();
      const { orderId, item } = await quotedBox(w);
      await save(w, orderId, [OTHERS[name]!(item())]);
      const key = (await now(w, orderId)).questions[0]!.key;
      ordered(
        await say(w, orderId, w.fah.as, key, {
          choice: "OTHER",
          eachSatang: 1,
        }),
      );
      expect(await now(w, orderId)).toMatchObject({
        // No cost is known, so nothing looks low.
        profit: { under: false },
      });
      expect(await question(w, orderId, "lowPrice")).toMatchObject({
        kind: "LOW_PRICE",
        replaced: true,
        asked: { by: "Fah" },
      });
      // Customer contact hears that the price waits, and no reason.
      const forNok = await w.read(orderId);
      expect(forNok.open).toEqual([{ step: "PRICE", count: 1 }]);
      expect(JSON.stringify(forNok)).not.toContain("replaced");
      expect(await confirm(w, orderId)).toMatchObject({
        code: "QUESTIONS_OPEN",
      });

      ordered(
        await say(w, orderId, w.korn.as, "lowPrice", { choice: "ALLOW" }),
      );
      expect(await asked(w, orderId)).toEqual([]);
      // The yes was for that price.
      ordered(
        await say(w, orderId, w.fah.as, key, {
          choice: "OTHER",
          eachSatang: 2,
        }),
      );
      expect(await asked(w, orderId)).toEqual(["LOW_PRICE"]);
      ordered(
        await say(w, orderId, w.korn.as, "lowPrice", { choice: "ALLOW" }),
      );
      expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    },
  );

  it("gives the new item back after a no", async () => {
    const w = await orderWorld();
    const { orderId } = await quotedBox(w);
    await save(w, orderId, [{ ...other, text: "Another box" }]);
    const { key } = (await now(w, orderId)).questions[0]!;
    const price = { choice: "OTHER", eachSatang: 1 } as const;
    ordered(await say(w, orderId, w.fah.as, key, price));
    ordered(
      await say(w, orderId, w.korn.as, "lowPrice", {
        choice: "REFUSE",
        words: "What does it cost?",
      }),
    );
    expect(await asked(w, orderId)).toEqual(["PRICE_NEEDED"]);
    expect(await question(w, orderId, key)).toMatchObject({
      asked: { by: "Fah" },
    });
  });

  it("asks nothing when one only goes, or one only comes", async () => {
    const w = await orderWorld();
    const { orderId, item } = await quotedBox(w);
    const extra = { ...other, amount: 1, text: "Delivery", unit: "งาน" };
    await save(w, orderId, [item(), extra]);
    const key = (await now(w, orderId)).questions[0]!.key;
    ordered(
      await say(w, orderId, w.fah.as, key, {
        choice: "OTHER",
        eachSatang: 100,
      }),
    );
    expect(await asked(w, orderId)).toEqual([]);
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    // Of two that are agreed, the one with the cost goes.
    const [, second] = (await w.read(orderId)).lines;
    await change(w, orderId, [{ ...extra, no: second!.no }]);
    expect(await asked(w, orderId)).toEqual([]);
  });

  it("is the same in a change of a running order", async () => {
    const w = await orderWorld();
    const { orderId } = await runningBox(w);
    await change(w, orderId, [{ ...other, text: "Mailer box, new" }]);
    const key = (await now(w, orderId)).questions[0]!.key;
    ordered(
      await say(w, orderId, w.fah.as, key, { choice: "OTHER", eachSatang: 1 }),
    );
    expect(await question(w, orderId, "lowPrice")).toMatchObject({
      replaced: true,
    });
    expect(await confirm(w, orderId)).toMatchObject({ code: "QUESTIONS_OPEN" });
  });
});

describe("2. A price that was made for a bigger number", () => {
  it("is asked again in a new order for half or fewer", async () => {
    const w = await orderWorld();
    const { item } = await runningBox(w);
    const { no: _no, ...line } = item();
    for (const [amount, kinds] of [
      [10_000, []],
      [5_001, []],
      [5_000, ["PRICE_NEEDED"]],
      [10, ["PRICE_NEEDED"]],
      [20_000, ["PRICE_NEEDED"]],
    ] as const) {
      const orderId = await create(w, [{ ...line, amount }]);
      expect([amount, await asked(w, orderId)]).toEqual([amount, kinds]);
      const first = (await now(w, orderId, w.nok.as)).questions[0];
      // The page can say for how many it was.
      if (kinds.length > 0)
        expect(first?.price).toMatchObject({
          ourSatang: 500,
          madeFor: pieces(10_000),
        });
    }
  });

  it("is asked again in a change, which closing the rest is not", async () => {
    const w = await orderWorld();
    const { orderId, item } = await runningBox(w);
    await change(w, orderId, [item(100)]);
    expect(await asked(w, orderId)).toEqual(["PRICE_NEEDED"]);
    expect(await question(w, orderId, "price:1", w.fah.as)).toMatchObject({
      price: { ourSatang: 500, madeFor: pieces(10_000) },
    });
    await save(w, orderId, [item(9_000)]);
    expect(await asked(w, orderId)).toEqual([]);
  });

  it("is the one the quotation has for the other number", async () => {
    const w = await orderWorld();
    const { orderId, item } = await quotedBox(w);
    // It also had a price for 4,000: 7.00, at a cost of 6.50.
    await w.world.t.run(async (ctx) => {
      for (const line of await ctx.db.query("salesQuotationLines").collect())
        await ctx.db.patch(line._id, {
          quantities: [
            { ...pieces(4_000), eachSatang: 700 },
            ...line.quantities,
          ],
          chosen: 1,
        });
      for (const cost of await ctx.db.query("salesLineCosts").collect())
        await ctx.db.patch(cost._id, { eachE4: [65_000, ...cost.eachE4] });
    });
    ordered(await w.confirm({ orderId }));
    await change(w, orderId, [item(4_000)]);
    const changed = await now(w, orderId);
    expect(changed.offer!.lines[0]).toMatchObject({ paysSatang: 700 });
    expect(changed.costs).toMatchObject([{ eachE4: 65_000 }]);
    // 7.1% is low, and the price of 10,000 would have hidden it.
    expect(await asked(w, orderId)).toEqual(["LOW_PRICE"]);
  });

  it("stays for a number near one it was said again for", async () => {
    const w = await orderWorld();
    const { orderId, item } = await runningBox(w);
    await change(w, orderId, [item(4_000)]);
    ordered(await say(w, orderId, w.fah.as, "price:1", { choice: "KEEP" }));
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    await change(w, orderId, [item(3_000)]);
    expect(await asked(w, orderId)).toEqual([]);
    await save(w, orderId, [item(2_000)]);
    expect(await asked(w, orderId)).toEqual(["PRICE_NEEDED"]);
  });

  it("cannot get there in small steps", async () => {
    const w = await orderWorld();
    const { orderId, item } = await runningBox(w);
    await change(w, orderId, [item(6_000)]);
    expect(await asked(w, orderId)).toEqual([]);
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    // Not half of 6,000, but less than half of what it was made for.
    await change(w, orderId, [item(4_000)]);
    expect(await asked(w, orderId)).toEqual(["PRICE_NEEDED"]);
  });

  it("is still the one for the whole number after the rest was closed", async () => {
    const w = await runningWorld();
    const orderId = await w.running([w.line(w.box, 10_000)]);
    await w.pack("SO-0001-1", 1_000);
    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "KEEP" }]),
    ).toMatchObject({ ok: true });
    expect((await w.read(orderId)).offer!.lines[0]).toMatchObject({
      paysSatang: 500,
    });
    // A change of nothing but the paper asks nothing either.
    const lines = await w.asAgreed(orderId);
    expect(await w.start(orderId, lines, { poNumber: "PO-2" })).toMatchObject({
      ok: true,
    });
    expect(await asked(w, orderId)).toEqual([]);
    const again = async (amount: number) =>
      asked(
        w,
        ordered(
          await w.nok.as.mutation(sales.orders.create, {
            requestId: w.requestId(),
            customerId: w.customerId,
            lines: [w.line(w.box, amount)],
          }),
        ).orderId,
      );
    expect(await again(1_000)).toEqual(["PRICE_NEEDED"]);
    expect(await again(10_000)).toEqual([]);
  });
});

/** Two items of one person: one with much profit, and one with little. */
async function ownPrices(w: World) {
  // `office` makes the prices of every quotation here, and may allow them too.
  await w.world.t.run((ctx) =>
    ctx.db.insert("membershipRoles", {
      orgId: w.world.orgA,
      membershipId: w.office.membershipId,
      roleId: w.rolesA.get("SALES_APPROVER")!,
      grantedAt: 0,
    }),
  );
  const good = await w.product("RWS-GOOD", "Good box");
  const low = await w.product("RWS-LOW", "Low box");
  const { orderId } = await w.fromQuotation(
    await w.accepted(
      [
        { productId: good, text: "Good box", eachSatang: 1_000 },
        { productId: low, text: "Low box", eachSatang: 330 },
      ].map((one) => ({ ...one, amount: 10_000, costE4: 30_000 })),
    ),
  );
  /** Without the good one the other is 9.1%, and 12% is the limit. */
  const onlyLow = {
    no: 2,
    kind: "PRODUCT",
    productId: low,
    text: "Low box",
    unit: "ใบ",
    amount: 10_000,
  } as const;
  return { orderId, onlyLow };
}

describe("3. Who made the price in the quotation", () => {
  const ALLOW = { choice: "ALLOW" } as const;

  it("does not say yes to it in the order", async () => {
    const w = await orderWorld();
    const { orderId, onlyLow } = await ownPrices(w);
    await save(w, orderId, [onlyLow]);
    expect(await question(w, orderId, "lowPrice", w.office.as)).toMatchObject({
      own: true,
      // Nobody but Customer contact did anything in this order.
      asked: { by: "Nok" },
    });
    expect(
      allowed(await say(w, orderId, w.office.as, "lowPrice", ALLOW)),
    ).toMatchObject({ code: "OWN_LOW_PRICE" });
    ordered(await say(w, orderId, w.korn.as, "lowPrice", ALLOW));
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
  });

  it("does not say yes to it in a change or in a later order", async () => {
    const w = await orderWorld();
    const { orderId, onlyLow } = await ownPrices(w);
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    const { no: _no, ...line } = onlyLow;
    const later = await create(w, [line]);
    await change(w, orderId, [onlyLow]);
    for (const id of [orderId, later])
      expect(
        allowed(await say(w, id, w.office.as, "lowPrice", ALLOW)),
      ).toMatchObject({
        code: "OWN_LOW_PRICE",
      });
  });

  it("does not gain by a limit they lowered", async () => {
    const w = await orderWorld();
    const { orderId, onlyLow } = await ownPrices(w);
    expect(
      allowed(
        await w.office.as.mutation(sales.settings.save, {
          requestId: w.requestId(),
          lowPriceBps: 500,
          expectedVersion: 0,
        }),
      ),
    ).toMatchObject({ written: true });
    await save(w, orderId, [onlyLow]);
    expect(await asked(w, orderId)).toEqual(["LOW_PRICE"]);
    expect((await now(w, orderId)).profit).toMatchObject({
      under: true,
      limitBps: 1_200,
    });
  });

  it("is nobody in old rows, which still read", async () => {
    const w = await orderWorld();
    const { orderId, onlyLow } = await ownPrices(w);
    await w.world.t.run(async (ctx) => {
      for (const { _id } of await ctx.db
        .query("salesQuotationVersions")
        .collect())
        await ctx.db.patch(_id, { readyBy: undefined });
      for (const { _id, known } of await ctx.db
        .query("salesOrderPrices")
        .collect()) {
        const { by: _by, agreed: _agreed, ...old } = known!;
        await ctx.db.patch(_id, {
          known: old,
          by: undefined,
          madeFor: undefined,
        });
      }
    });
    expect((await w.read(orderId)).offer!.lines).toMatchObject([
      { paysSatang: 1_000 },
      { paysSatang: 330 },
    ]);
    await save(w, orderId, [onlyLow]);
    ordered(await say(w, orderId, w.office.as, "lowPrice", ALLOW));
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
  });
});

describe("4. A product for what was quoted in words", () => {
  const words = async (w: World) => {
    const { orderId } = await w.fromQuotation(
      await w.accepted([
        {
          text: "Mailer  box",
          amount: 10_000,
          eachSatang: 500,
          costE4: 30_000,
        },
      ]),
    );
    const item = (productId?: ProductId): Typed => ({
      ...MAILER,
      no: 1,
      amount: 10_000,
      kind: "PRODUCT",
      ...(productId ? { productId } : {}),
    });
    return { orderId, item };
  };

  it("keeps the price and the cost, and the Price setter looks at it", async () => {
    const w = await orderWorld();
    const { orderId, item } = await words(w);
    const big = await w.product("RWS-BIG", "Big wooden crate");
    await save(w, orderId, [item(big)]);
    expect(await question(w, orderId, "price:1", w.fah.as)).toMatchObject({
      kind: "PRICE_NEEDED",
      price: { ourSatang: 500 },
      choices: expect.arrayContaining(["KEEP"]) as unknown,
    });
    expect(await confirm(w, orderId)).toMatchObject({ code: "QUESTIONS_OPEN" });
    // One tap, which stays when it is saved again.
    ordered(await say(w, orderId, w.fah.as, "price:1", { choice: "KEEP" }));
    await save(w, orderId, [item(big)]);
    expect(await asked(w, orderId)).not.toContain("PRICE_NEEDED");
    expect(await now(w, orderId)).toMatchObject({
      offer: { lines: [{ paysSatang: 500 }] },
      costs: [{ eachE4: 30_000 }],
    });
    // Another product is another question, and only the words is none.
    const small = await w.product("RWS-SMALL", "Small tray");
    await save(w, orderId, [item(small)]);
    expect(await asked(w, orderId)).toContain("PRICE_NEEDED");
    await save(w, orderId, [item()]);
    expect(await asked(w, orderId)).not.toContain("PRICE_NEEDED");
  });

  it("asks nothing for the one with the same name", async () => {
    const w = await orderWorld();
    const { orderId, item } = await words(w);
    await save(w, orderId, [item(await w.product("RWS-BOX", "mailer BOX"))]);
    expect(await asked(w, orderId)).not.toContain("PRICE_NEEDED");
  });

  it("asks nothing when the Planner says what is made", async () => {
    const w = await orderWorld();
    const { orderId, item } = await words(w);
    const big = await w.product("RWS-BIG", "Big wooden crate");
    await save(w, orderId, [item()]);
    ordered(
      await w.answer({ orderId }, w.krit.as, "make:1", {
        choice: "OTHER",
        productId: big,
        perPallet: 1_000,
      }),
    );
    expect(await asked(w, orderId)).toEqual([]);
  });

  it("is asked in a change as well", async () => {
    const w = await orderWorld();
    const { orderId, item } = await words(w);
    ordered(
      await w.answer({ orderId }, w.krit.as, "make:1", { choice: "NO_JOB" }),
    );
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    const big = await w.product("RWS-BIG", "Big wooden crate");
    await change(w, orderId, [item(big)]);
    expect(await asked(w, orderId)).toContain("PRICE_NEEDED");
  });
});

describe("5. The yes over the credit limit", () => {
  it("does not count when they owe more at the moment of confirming", async () => {
    const w = await orderWorld();
    const order = await w.bakery();
    ordered(
      await w.answer(order, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 290,
      }),
    );
    ordered(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" }));
    expect(await asked(w, order.orderId)).toEqual([]);
    await w.owes(order.customerId, 10_000_000);
    expect(await confirm(w, order.orderId)).toMatchObject({
      code: "QUESTIONS_OPEN",
    });
    expect(await question(w, order.orderId, "credit")).toMatchObject({
      credit: { owedSatang: 14_500_000, overSatang: 13_118_000 },
    });
    ordered(await w.answer(order, w.korn.as, "credit", { choice: "ALLOW" }));
    expect(await confirm(w, order.orderId)).toMatchObject({ ok: true });
  });
});

describe("6. Other jobs of the same item", () => {
  it("are told only to who may enter their warehouse", async () => {
    const w = await orderStockWorld();
    const orderId = await w.bangPu();
    await w.floor(stockJobs.create, {
      number: "FO-9001",
      customerId: w.customerId,
      productId: w.tray,
      ordered: 8_000,
      perPallet: 1_000,
      deliveryOn: null,
    });
    const som = await w.member("Som", "SALES_CONTACT");
    const seen = async () =>
      allowed(
        await som.as.query(sales.ordersFollow.get, { orderId }),
      )!.lines.flatMap(({ otherJobs }) => otherJobs.map((one) => one.number));
    expect(await seen()).toEqual(["FO-9001"]);
    await w.world.t.run((ctx) =>
      ctx.db.patch(som.membershipId, { scopeMode: "WAREHOUSE_SCOPED" }),
    );
    expect(await seen()).toEqual([]);
  });
});

describe("7. A customer that is archived", () => {
  const archive = (w: World) =>
    w.world.t.run((ctx) => ctx.db.patch(w.customerId, { status: "ARCHIVED" }));

  it("gets no order, also of one with only words", async () => {
    const w = await orderWorld();
    const { orderId } = await w.fromQuotation(
      await w.accepted([
        {
          kind: "TEXT",
          text: "Repair of pallets",
          amount: 1,
          eachSatang: 50_000,
          costE4: 1_000_000,
        },
      ]),
    );
    await archive(w);
    expect(await confirm(w, orderId)).toMatchObject({
      ok: false,
      code: "CUSTOMER_ARCHIVED",
    });
    expect((await w.read(orderId)).status).not.toBe("RUNNING");
  });

  it("has a running order made smaller or closed, and not bigger", async () => {
    const w = await runningWorld();
    const orderId = await w.running([
      w.line(w.box, 10_000),
      w.line(w.tray, 2_000),
    ]);
    await archive(w);
    const [box, tray] = await w.asAgreed(orderId);
    const of = (amount: number) => ({ ...box!, quantity: pieces(amount) });
    await w.start(orderId, [of(11_000), tray!]);
    expect(await w.confirm(orderId)).toMatchObject({
      code: "CUSTOMER_ARCHIVED",
    });
    const write = async (lines: Awaited<ReturnType<typeof w.asAgreed>>) =>
      ordered(
        await w.nok.as.mutation(sales.orders.save, {
          ...(await w.at(orderId)),
          lines,
        }),
      );
    const { no: _no, ...another } = tray!;
    await write([of(9_000), another]);
    expect(await w.confirm(orderId)).toMatchObject({
      code: "CUSTOMER_ARCHIVED",
    });
    await write([of(9_000)]);
    expect(await asked(w, orderId)).toEqual([]);
    expect(await w.confirm(orderId)).toMatchObject({ ok: true });
    await w.pack("SO-0001-1", 1_000);
    expect(
      await w.close(orderId, [{ line: 1, here: 1_000, made: "KEEP" }]),
    ).toMatchObject({ ok: true });
  });
});

describe("8. Something that was given for nothing", () => {
  const sample = async (w: World, eachSatang = 0) => {
    const box = await w.product("RWS-FREE", "Sample box");
    const { orderId } = await w.fromQuotation(
      await w.accepted([
        {
          productId: box,
          text: "Sample box",
          amount: 10,
          eachSatang,
          costE4: 30_000,
        },
        // Something that is paid: a quotation is not for nothing.
        { text: "Delivery", amount: 1, eachSatang: 500_000, costE4: 10_000 },
      ]),
    );
    const item = (amount: number): Typed => ({
      kind: "PRODUCT",
      productId: box,
      text: "Sample box",
      unit: "ใบ",
      amount,
    });
    return { orderId, item };
  };
  const onPrice = async (w: World, orderId: OrderId) =>
    (await now(w, orderId)).questions.flatMap(({ kind, line, state }) =>
      line === 1 && state !== "ANSWERED" && kind !== "MAKE" ? [kind] : [],
    );

  it("stays as it was quoted, for that number only", async () => {
    const w = await orderWorld();
    const { orderId, item } = await sample(w);
    expect(await onPrice(w, orderId)).toEqual([]);
    for (const [amount, kinds] of [
      [11, ["PRICE_NEEDED"]],
      [9, ["PRICE_NEEDED"]],
      [10, []],
    ] as const) {
      await save(w, orderId, [{ ...item(amount), no: 1 }]);
      expect([amount, await onPrice(w, orderId)]).toEqual([amount, kinds]);
    }
  });

  it("is asked in every later order, and for more in a change", async () => {
    const w = await orderWorld();
    const { orderId, item } = await sample(w);
    ordered(
      await w.answer({ orderId }, w.krit.as, "make:2", { choice: "NO_JOB" }),
    );
    expect(await confirm(w, orderId)).toMatchObject({ ok: true });
    for (const amount of [10, 11, 10_000]) {
      const later = await create(w, [item(amount)]);
      expect(await onPrice(w, later)).toEqual(["PRICE_NEEDED"]);
      // Given again, it is the answer of a person and not of a list.
      ordered(
        await say(w, later, w.fah.as, "price:1", {
          choice: "OTHER",
          eachSatang: 0,
        }),
      );
      expect(await onPrice(w, later)).toEqual([]);
    }
    await change(w, orderId, [{ ...item(11), no: 1 }]);
    expect(await onPrice(w, orderId)).toEqual(["PRICE_NEEDED"]);
    await save(w, orderId, [{ ...item(10), no: 1 }]);
    expect(await onPrice(w, orderId)).toEqual([]);
    // Who types the order hears before that it is asked.
    const known = allowed(
      await w.nok.as.query(sales.ordersReads.known, {
        customerId: w.customerId,
        today: day(0),
      }),
    );
    expect(known.find(({ text }) => text === "Sample box")).toMatchObject({
      paysSatang: 0,
      ask: true,
    });
  });
});

describe("9. The limit of a customer with many open orders", () => {
  it("reads what is open once, and takes off what an order counts itself", async () => {
    const w = await orderWorld();
    const order = await w.bakery();
    const price = { choice: "OTHER", eachSatang: 290 } as const;
    ordered(await w.answer(order, w.fah.as, "price:1", price));
    for (let i = 0; i < 30; i += 1) await w.owes(order.customerId, 1_000 + i);
    // Ten more that are checked.
    for (let i = 0; i < 10; i += 1)
      ordered(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId: order.customerId,
          lines: [{ ...order.lines[0]!, quantity: pieces(20_000) }],
        }),
      );
    await w.world.t.run(async (ctx) => {
      const own = (await ctx.db.query("memberships").collect()).find(
        ({ userId, orgId }) =>
          userId === w.world.userA && orgId === w.world.orgA,
      )!;
      await ctx.db.insert("membershipRoles", {
        orgId: w.world.orgA,
        membershipId: own._id,
        roleId: w.rolesA.get("SALES_APPROVER")!,
        grantedAt: 0,
      });
    });
    const { value, reads } = await countedReads(w.world, creditLimits.set, {
      requestId: w.requestId(),
      customerId: order.customerId,
      limitSatang: 1_000_000,
      expectedVersion: 1,
    });
    expect(value).toMatchObject({ ok: true, value: { written: true } });
    // 31 are open, and ten that are checked read their own.
    expect(reads.get("salesOrderSums")).toBeLessThan(31 + 3 * 10);
    expect(reads.get("salesOrders")).toBeLessThan(31 + 6 * 11);
    const owed = 4_500_000 + 30 * 1_000 + (29 * 30) / 2;
    const asksCredit = async (orderId: OrderId) =>
      (await question(w, orderId, "credit"))?.credit;
    const { orders } = allowed(
      await w.korn.as.query(sales.ordersReads.list, {
        group: "OPEN",
        pageSize: 50,
      }),
    );
    for (const { orderId } of orders.slice(0, 2))
      expect(await asksCredit(orderId)).toMatchObject({ owedSatang: owed });
  });

  it("does not count a running order twice while it is changed", async () => {
    const w = await orderWorld();
    const { orderId, item } = await runningBox(w);
    const before = (await w.read(orderId)).offer!.money.totalSatang;
    await w.owes(w.customerId, 700_000);
    await change(w, orderId, [item(12_000)]);
    await w.limit(w.customerId, 1_000_000);
    expect((await question(w, orderId, "credit"))?.credit).toMatchObject({
      owedSatang: 700_000,
      totalSatang: (before * 12) / 10,
    });
  });
});

describe("An answer about a price we do not know", () => {
  const SAID = { choice: "OTHER", eachSatang: 1 } as const;
  const sticker: Typed = {
    kind: "PRODUCT",
    text: "Round sticker",
    unit: "ใบ",
    amount: 10_000,
  };
  /** 0.01 is said for the sticker on line `no`, which then is other things. */
  async function becomesOthers(w: World, orderId: OrderId, no: number) {
    const key = `price:${no}`;
    const of = (more: Partial<Typed>): Typed => ({ ...sticker, no, ...more });
    const others = (await now(w, orderId)).lines.flatMap(
      ({ no: other, kind, productId, text, unit, quantity }): Typed[] =>
        other === no
          ? []
          : [
              {
                ...{ no: other, kind, text, unit, amount: quantity.units },
                ...(productId ? { productId } : {}),
              },
            ],
    );
    const stays = async (item: Typed) => {
      await save(w, orderId, [...others, item]);
      return (await question(w, orderId, key))!.state === "ANSWERED";
    };
    const asksAgain = async (item: Typed) => {
      expect([item, await stays(item)]).toEqual([item, false]);
      ordered(await say(w, orderId, w.fah.as, key, SAID));
    };
    ordered(await say(w, orderId, w.fah.as, key, SAID));
    // The same words, as somebody else types them.
    expect(await stays(of({ text: " round  STICKER" }))).toBe(true);
    await asksAgain(of({ text: "Wooden crate" }));
    await asksAgain(of({ text: "Wooden crate", unit: "กล่อง" }));
    const crate = await w.product("RWS-CRATE", "Wooden crate");
    const tray = await w.product("RWS-TRAY", "Tray");
    await asksAgain(of({ text: "Wooden crate", productId: crate }));
    // With a product the words are only what the paper says.
    expect(await stays(of({ text: "Crate, big", productId: crate }))).toBe(
      true,
    );
    await asksAgain(of({ text: "Crate, big", productId: tray }));
  }

  it("is for that item, before the order is confirmed", async () => {
    const w = await orderWorld();
    await becomesOthers(w, await create(w, [sticker]), 1);
  });

  it("is for that item, in a change", async () => {
    const w = await orderWorld();
    const { orderId, item } = await runningBox(w);
    await change(w, orderId, [item(), sticker]);
    await becomesOthers(w, orderId, 2);
  });

  it("stays when the Planner says what is made", async () => {
    const w = await orderWorld();
    const orderId = await create(w, [sticker]);
    ordered(await say(w, orderId, w.fah.as, "price:1", SAID));
    ordered(
      await w.answer({ orderId }, w.krit.as, "make:1", {
        choice: "OTHER",
        productId: await w.product("RWS-STICK", "Label, round"),
        perPallet: 1_000,
      }),
    );
    expect(await asked(w, orderId)).toEqual([]);
  });
});

describe("the lines an order gets from its quotation", () => {
  it("keeps a paid line beside a free one, and never copies the sample to a new line", async () => {
    const w = await orderWorld();
    const productId = await w.product("BOX-DUP", "Mailer box");
    const item = { productId, ...MAILER, amount: 10, kind: "PRODUCT" as const };
    const { orderId } = await w.fromQuotation(
      await w.accepted([
        { ...item, eachSatang: 0, costE4: 1000 },
        { ...item, eachSatang: 1000, costE4: 2000 },
      ]),
    );
    expect((await w.read(orderId)).offer?.money.netSatang).toBe(10000);
    await save(w, orderId, [
      { ...item, no: 2, amount: 11 },
      { ...item, no: 1 },
      item,
    ]);
    expect(await question(w, orderId, "price:2")).toBeUndefined();
    expect(await question(w, orderId, "price:3")).toMatchObject({
      kind: "PRICE_NEEDED",
    });
    expect((await w.read(orderId)).offer?.money.netSatang).toBe(11000);
  });

  it("does not give a second line the first one's 100% discount", async () => {
    const w = await orderWorld();
    const productId = await w.product("BOX-OFF", "Mailer box");
    const item = { productId, ...MAILER, amount: 10, kind: "PRODUCT" as const };
    const quotation = await w.accepted([
      { ...item, eachSatang: 1000, costE4: 1000 },
      { text: "Delivery", amount: 1, eachSatang: 50000, costE4: 1000 },
    ]);
    await w.world.t.run(async (ctx) => {
      const first = (await ctx.db.query("salesQuotationLines").collect()).find(
        (line) => line.productId === productId,
      )!;
      await ctx.db.patch(first._id, {
        discount: { kind: "PERCENT", value: 10000 },
      });
    });
    const { orderId } = await w.fromQuotation(quotation);
    await save(w, orderId, [{ ...item, no: 1 }, item]);
    expect(await question(w, orderId, "price:1")).toBeUndefined();
    expect(await question(w, orderId, "price:3")).toMatchObject({
      kind: "PRICE_NEEDED",
    });
  });

  it.each(["quotation", "change"])(
    "follows each item and amount through a reorder of a %s",
    async (source) => {
      const w = await orderWorld();
      const a = {
        productId: await w.product("A", "Mailer box"),
        ...MAILER,
        amount: 10,
        kind: "PRODUCT" as const,
      };
      const b = {
        ...a,
        productId: await w.product("B", "Tray"),
        text: "Tray",
        amount: 15,
      };
      const { orderId } = await w.fromQuotation(
        await w.accepted(
          [
            { ...a, eachSatang: 1000, costE4: 2000 },
            { ...b, eachSatang: 500, costE4: 1000 },
          ],
          { discount: { kind: "PERCENT", value: 500 } },
        ),
      );
      const reversed = [
        { ...b, no: 2 },
        { ...a, no: 1 },
      ];
      if (source === "change") {
        expect(await confirm(w, orderId)).toMatchObject({ status: "RUNNING" });
        await change(w, orderId, reversed);
      } else await save(w, orderId, reversed);
      expect(await asked(w, orderId)).not.toContain("DISCOUNT");
      await save(w, orderId, [
        { ...b, no: 2, amount: 10 },
        { ...a, no: 1, amount: 15 },
      ]);
      expect(await asked(w, orderId)).toContain("DISCOUNT");
    },
  );
});
