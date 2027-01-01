/** Ways around the yes for a low price, and who hears of them. */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { day, orderWorld, pieces } from "../fixtures/order-world";
import {
  allowed,
  BOX,
  BOX_COST,
  sales,
  salesWorld,
  saved,
  TERMS,
} from "../fixtures/sales-world";

type World = Pick<
  Awaited<ReturnType<typeof salesWorld>>,
  "korn" | "requestId" | "world"
>;
type Person = World["korn"]["as"];
type At = { quotationId: Id<"salesQuotations">; revision: number };

const see = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.get, { quotationId }))!;
const history = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.history, { quotationId })).events;
const NEEDS_YES = { ok: false, code: "LOW_PRICE_NEEDS_YES" };
const REASON = "They want another box.";

describe("what a Cost maker priced", () => {
  it.each(["productId", "kind", "unit"] as const)(
    "requires the cost right to change the %s",
    async (field) => {
      const w = await orderWorld();
      const cost = await w.costed();
      const args = await w.priceArgs(cost);
      const line = args.lines[0]!;
      const replacement = {
        productId: await w.product("BIG", "Large box"),
        kind: "TEXT" as const,
        unit: "pack",
      };
      const input = {
        ...args,
        lines: [{ ...line, [field]: replacement[field] }],
      };
      const priceWithProducts = await w.member(
        "PriceWithProducts",
        "ORG_ADMIN",
        "SALES_PRICE",
      );
      for (const as of [w.fah.as, priceWithProducts.as])
        expect(
          allowed(
            await as.mutation(sales.prices.save, {
              ...input,
              requestId: w.requestId(),
            }),
          ),
        ).toEqual({
          ok: false,
          code: "COST_MAKER_NEEDED",
          field: `lines.0.${field}`,
        });
      const both = await w.member(
        "Both",
        "ORG_ADMIN",
        "SALES_COST",
        "SALES_PRICE",
      );
      saved(
        await both.as.mutation(sales.prices.save, {
          ...input,
          requestId: w.requestId(),
        }),
      );
    },
  );

  it("lets a Price setter reword a cost line and shows both first lines only to price readers", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const args = await w.priceArgs(cost);
    const input = {
      ...args,
      ready: false,
      lines: [{ ...args.lines[0]!, text: "New wording\nSecond line" }],
    };
    const first = saved(await w.fah.as.mutation(sales.prices.save, input));
    saved(await w.fah.as.mutation(sales.prices.save, input));
    saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...input,
        ...w.at(first),
        ready: true,
      }),
    );
    const changes = async (as: Person) =>
      (await history(as, cost.quotationId)).filter(
        ({ kind }) => kind === "COST_LINE_REWORDED",
      );
    for (const as of [w.fah.as, w.korn.as])
      expect(await changes(as)).toEqual([
        expect.objectContaining({
          by: "Fah",
          text: `${BOX.text} → New wording`,
        }),
      ]);
    for (const as of [w.nok.as, w.beam.as])
      expect(await changes(as)).toEqual([]);
  });
});

describe("a line of the Price setter that the Cost maker priced", () => {
  const TEXT = {
    kind: "TEXT" as const,
    text: "Custom box",
    unit: "ใบ",
    quantities: [{ units: 1_000, scale: 0 }],
  };
  const price = (eachSatang: number) => ({
    ...TEXT,
    quantities: [{ ...TEXT.quantities[0]!, eachSatang }],
    chosen: 0,
  });
  /** They add it without a cost, and ask the Cost maker for one. */
  async function start(eachE4: number | null) {
    const w = await salesWorld();
    const save = async (from: At, lines: unknown[], more = {}) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...w.at(from),
          lines: lines as never,
          terms: TERMS,
          ready: true,
          ...more,
        }),
      );
    const asked = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: { what: "Custom box" },
        askForCost: false,
      }),
    );
    const begun = saved(
      await w.fah.as.mutation(sales.prices.startWithoutCost, w.at(asked)),
    );
    const own = saved({
      ok: true,
      value: await save(begun, [price(100)], { ready: false }),
    });
    const sent = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(own),
        question: "What does it cost?",
      }),
    );
    const { lineId } = (await see(w.fah.as, sent.quotationId)).lines[0]!;
    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(sent),
        lines: [
          { ...TEXT, lineId, eachE4: [eachE4], extras: [] },
          { ...BOX, ...BOX_COST },
        ],
        finish: true,
      }),
    );
    const box = (await see(w.fah.as, sent.quotationId)).lines[1]!;
    return { ...w, save, cost, lineId, box };
  }

  it("is the Cost maker's from then on", async () => {
    const { save, cost, lineId } = await start(100_000);
    for (const other of [null, { eachE4: [1], extras: [] }])
      expect(
        await save(cost, [{ ...price(100), lineId, cost: other }]),
      ).toEqual({
        ok: false,
        code: "COST_MAKER_NEEDED",
        field: "lines.0.cost",
      });
    // At a price under what it costs, or as another line: a yes is needed.
    expect(await save(cost, [{ ...price(100), lineId }])).toEqual(NEEDS_YES);
    expect(await save(cost, [price(100)])).toEqual(NEEDS_YES);
  });

  it("stays theirs when the Cost maker says nothing about it", async () => {
    const { save, cost, lineId, box } = await start(null);
    const kept = {
      lineId: box.lineId,
      kind: box.kind,
      text: box.text,
      unit: box.unit,
      quantities: box.quantities.map((one) => ({ ...one, eachSatang: 430 })),
      chosen: 0,
    };
    expect(
      await save(cost, [
        { ...price(100), lineId, cost: { eachE4: [5_000], extras: [] } },
        kept,
      ]),
    ).toMatchObject({ status: "READY" });
  });
});

describe("another quantity on the paper", () => {
  it("needs the same yes when it is under the limit, and is no other price then", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const save = async (from: At, prices: number[], more = {}) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...(await w.priceArgs(from, prices)),
          ...more,
        }),
      );
    // 12,000 counts in the total and is fine; 8,000 is offered at a loss.
    expect(await save(cost, [100, 420])).toEqual(NEEDS_YES);
    const ask = saved({
      ok: true,
      value: await save(cost, [100, 420], { reason: REASON }),
    });
    expect(ask.status).toBe("TO_APPROVE");
    expect(await see(w.korn.as, ask.quotationId)).toMatchObject({
      offer: { money: { netSatang: 5_040_000 } },
      profit: { profitSatang: 907_200, under: true },
    });
    const yes = saved(
      await w.korn.as.mutation(sales.approvals.answer, {
        ...w.at(ask),
        yes: true,
      }),
    );
    const back = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(yes)),
    );
    expect(await save(back, [99, 420])).toEqual(NEEDS_YES);
    expect(await save(back, [100, 420])).toMatchObject({ status: "READY" });
  });
});

describe("a line of the Cost maker that is taken away", () => {
  const OWN = {
    kind: "TEXT" as const,
    text: "Mailer box, ours",
    unit: "ใบ",
    quantities: [{ units: 12_000, scale: 0, eachSatang: 300 }],
    chosen: 0,
  };
  const DELIVERY = {
    ...OWN,
    text: "Delivery",
    quantities: [{ units: 1, scale: 0, eachSatang: 50_000 }],
  };
  /** Two lines with a cost: the box, and the same once more. */
  async function start() {
    const w = await salesWorld();
    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(await w.requested()),
        lines: [
          { ...BOX, ...BOX_COST },
          { ...BOX, text: "Second box\nwith a lid", ...BOX_COST },
        ],
        finish: true,
      }),
    );
    const save = async (
      from: At,
      lines: (at: number) => unknown[],
      more = {},
    ) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...(await w.priceArgs(from)),
          lines: lines(0) as never,
          ...more,
        }),
      );
    const kept = (await w.priceArgs(cost)).lines;
    return { ...w, cost, kept, save };
  }
  const done = (
    answer: Awaited<ReturnType<Awaited<ReturnType<typeof start>>["save"]>>,
  ) => saved({ ok: true, value: answer });

  it.each([
    ["without a cost", {}],
    ["with a tiny one", { cost: { eachE4: [1], extras: [] } }],
  ])("needs a yes when one of their own %s comes instead", async (_, cost) => {
    const w = await start();
    const lines = () => [{ ...OWN, ...cost }];
    expect(await w.save(w.cost, lines)).toEqual(NEEDS_YES);
    const ask = done(await w.save(w.cost, lines, { reason: REASON }));
    expect(ask.status).toBe("TO_APPROVE");
    const { quotationId } = ask;
    for (const as of [w.fah.as, w.korn.as]) {
      expect(await see(as, quotationId)).toMatchObject({
        profit: { costLineTaken: true, under: false },
        lowPrice: { reason: REASON },
      });
      expect(await history(as, quotationId)).toContainEqual(
        expect.objectContaining({
          kind: "COST_LINE_TAKEN",
          by: "Fah",
          text: "Mailer box 260 × 180 × 60 mm\nSecond box",
        }),
      );
    }
    // Who is not told of a low price is not told of this.
    for (const as of [w.nok.as, w.beam.as]) {
      const all = JSON.stringify([
        await see(as, quotationId),
        await history(as, quotationId),
      ]);
      expect(all).not.toMatch(/costLineTaken|COST_LINE_TAKEN|LOW_PRICE|under/);
      expect((await see(as, quotationId)).status).toBe("PRICING");
    }
    const yes = saved(
      await w.korn.as.mutation(sales.approvals.answer, {
        ...w.at(ask),
        yes: true,
      }),
    );
    // The yes counts for the same again, and not for another price.
    const back = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(yes)),
    );
    const own = (await see(w.fah.as, quotationId)).lines[0]!.lineId;
    const again = (eachSatang: number) => () => [
      {
        ...OWN,
        ...cost,
        lineId: own,
        quantities: [{ units: 12_000, scale: 0, eachSatang }],
      },
    ];
    expect(await w.save(back, again(299))).toEqual(NEEDS_YES);
    expect(await w.save(back, again(300))).toMatchObject({ status: "READY" });
  });

  it("is remembered when it went in a save before", async () => {
    const w = await start();
    const first = done(
      await w.save(w.cost, () => [w.kept[0]], { ready: false }),
    );
    expect(await w.save(first, () => [w.kept[0], DELIVERY])).toEqual(NEEDS_YES);
  });

  it("needs none when nothing of their own is there", async () => {
    const w = await start();
    const ready = done(await w.save(w.cost, () => [w.kept[0]]));
    expect(ready.status).toBe("READY");
    // Their own line next to all of the Cost maker's is no replacement.
    const other = await start();
    expect(
      done(await other.save(other.cost, () => [...other.kept, DELIVERY]))
        .status,
    ).toBe("READY");
  });

  it("goes to the next version, until the Cost maker saves", async () => {
    const w = await start();
    const ready = done(await w.save(w.cost, () => [w.kept[0]]));
    const sent = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
    );
    const { lines } = await w.priceArgs(next);
    const withDelivery = () => [lines[0], DELIVERY];
    expect(await w.save(next, withDelivery)).toEqual(NEEDS_YES);
    const asked = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(next),
        question: "Is this right?",
      }),
    );
    const costed = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(asked),
        lines: [{ ...BOX, lineId: lines[0]!.lineId, ...BOX_COST }],
        finish: true,
      }),
    );
    expect((await see(w.fah.as, next.quotationId)).profit).not.toHaveProperty(
      "costLineTaken",
    );
    expect(await w.save(costed, withDelivery)).toMatchObject({
      status: "READY",
    });
  });

  it("is theirs to take for somebody who may set a cost", async () => {
    const w = await start();
    const both = await w.member("Both", "SALES_PRICE", "SALES_COST");
    const args = await w.priceArgs(w.cost);
    const answer = allowed(
      await both.as.mutation(sales.prices.save, {
        ...args,
        lines: [w.kept[0]!, DELIVERY],
      }),
    );
    expect(answer).toMatchObject({ status: "READY" });
  });

  it("passes by itself for the only approver, who sets the price too", async () => {
    const w = await start();
    const dao = await w.member("Dao", "SALES_PRICE", "SALES_APPROVER");
    const save = async () =>
      allowed(
        await dao.as.mutation(sales.prices.save, {
          ...(await w.priceArgs(w.cost)),
          lines: [OWN],
        }),
      );
    expect(await save()).toEqual(NEEDS_YES);
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "REVOKED" }),
    );
    expect(await save()).toMatchObject({ status: "READY" });
  });
});

const setLimit = async (
  w: World,
  as: Person,
  lowPriceBps: number,
  expectedVersion: number,
) =>
  expect(
    allowed(
      await as.mutation(sales.settings.save, {
        requestId: w.requestId(),
        lowPriceBps,
        expectedVersion,
      }),
    ),
  ).toMatchObject({ written: true });
const limits = async (as: Person) =>
  allowed(await as.query(sales.settings.get, { at: Date.now() }));

describe("a limit that somebody lowered", () => {
  /** 3.80 at a cost of 3.4440: 9.4%. */
  const LOW = [430, 380];
  async function start() {
    const w = await salesWorld();
    const dao = await w.member("Dao", "SALES_PRICE", "SALES_APPROVER");
    const cost = await w.costed();
    const finish = async (as: Person, more = {}) =>
      allowed(
        await as.mutation(sales.prices.save, {
          ...(await w.priceArgs(cost, LOW)),
          ...more,
        }),
      );
    return { ...w, dao, finish };
  }

  it("does not count for their own price, however many steps it took", async () => {
    const w = await start();
    await setLimit(w, w.dao.as, 1_100, 0);
    await setLimit(w, w.dao.as, 500, 1);
    expect(await w.finish(w.dao.as)).toEqual(NEEDS_YES);
    expect(await limits(w.dao.as)).toEqual({
      lowPriceBps: 500,
      mineBps: 1_200,
      lowered: { by: "Dao", mine: true, fromBps: 1_200 },
      version: 2,
    });
    // The page says the same as the server, with the limit that counted.
    const kept = saved({
      ok: true,
      value: await w.finish(w.dao.as, { ready: false }),
    });
    expect((await see(w.korn.as, kept.quotationId)).profit).toMatchObject({
      under: true,
      limitBps: 1_200,
    });
  });

  it("counts for everybody else at once", async () => {
    const w = await start();
    await setLimit(w, w.dao.as, 500, 0);
    expect(await limits(w.fah.as)).toMatchObject({
      lowPriceBps: 500,
      mineBps: 500,
      lowered: { by: "Dao", mine: false },
    });
    expect(await w.finish(w.fah.as)).toMatchObject({ status: "READY" });
  });

  it("counts for them once another approver saved the same number", async () => {
    const w = await start();
    await setLimit(w, w.dao.as, 500, 0);
    await setLimit(w, w.korn.as, 500, 1);
    expect(await limits(w.dao.as)).toEqual({
      lowPriceBps: 500,
      mineBps: 500,
      version: 2,
    });
    expect(await w.finish(w.dao.as)).toMatchObject({ status: "READY" });
  });

  it("is not confirmed by the days of the reminder, which share the row", async () => {
    const w = await start();
    await setLimit(w, w.dao.as, 500, 0);
    expect(
      allowed(
        await w.nok.as.mutation(sales.settings.saveReminder, {
          requestId: w.requestId(),
          remindDays: 20,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject({ written: true });
    expect(await w.finish(w.dao.as)).toEqual(NEEDS_YES);
  });

  it("counts for the only approver, and a higher one for everybody", async () => {
    const w = await start();
    await setLimit(w, w.dao.as, 500, 0);
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "REVOKED" }),
    );
    expect(await limits(w.dao.as)).toMatchObject({ mineBps: 500 });
    const ready = saved({ ok: true, value: await w.finish(w.dao.as) });
    expect((await see(w.fah.as, ready.quotationId)).profit).toMatchObject({
      under: false,
      limitBps: 500,
    });
    await setLimit(w, w.dao.as, 2_000, 1);
    expect(await limits(w.dao.as)).toEqual({
      lowPriceBps: 2_000,
      mineBps: 2_000,
      version: 2,
    });
  });

  it("means what it meant before for a row without who changed it", async () => {
    const w = await start();
    await w.world.t.run((ctx) =>
      ctx.db.insert("salesSettings", {
        orgId: w.world.orgA,
        lowPriceBps: 500,
        version: 1,
        updatedAt: 1,
        updatedByUserId: w.dao.userId,
      }),
    );
    expect(await limits(w.dao.as)).toEqual({
      lowPriceBps: 500,
      mineBps: 500,
      version: 1,
    });
    expect(await w.finish(w.dao.as)).toMatchObject({ status: "READY" });
  });

  describe("in an order", () => {
    /** 3.90 for what costs 3.4440: 11.7%. Only the price of it is asked. */
    async function typed(priceBy: "dao" | "fah", lower = true) {
      const w = await orderWorld();
      const dao = await w.member("Dao", "SALES_PRICE", "SALES_APPROVER");
      if (lower) await setLimit(w, dao.as, 500, 0);
      const written = await w.rayong();
      await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
      await w.answer(written, w.nok.as, `day:${day(13)}`, { choice: "KEEP" });
      const save = async (many: number) =>
        allowed(
          await w.nok.as.mutation(sales.orders.save, {
            ...w.atOrder(await w.read(written.orderId)),
            lines: [
              {
                ...written.lines[0]!,
                quantity: pieces(many),
                deliveries: [
                  { no: 1, quantity: pieces(many), wantedOn: day(13) },
                ],
              },
            ],
          }),
        );
      await save(12_000);
      const price = async (as: Person) =>
        allowed(
          await w.answer(written, as, "price:1", {
            choice: "OTHER",
            eachSatang: 390,
          }),
        );
      expect(await price(priceBy === "dao" ? dao.as : w.fah.as)).toMatchObject({
        ok: true,
      });
      const low = async () =>
        (await w.read(written.orderId, w.korn.as)).questions.find(
          ({ kind }) => kind === "LOW_PRICE",
        );
      return { ...w, dao, orderId: written.orderId, low, price, save };
    }

    it("counts for the price of another, and not for their own", async () => {
      expect(await (await typed("fah")).low()).toBeUndefined();
      const w = await typed("dao");
      expect(await w.low()).toMatchObject({
        state: "ASKED",
        asked: { by: "Dao" },
      });
      expect((await w.read(w.orderId, w.korn.as)).profit).toMatchObject({
        under: true,
        limitBps: 1_200,
      });
      // Somebody else who confirms it does not make it theirs.
      expect(allowed(await w.confirm({ orderId: w.orderId }))).toMatchObject({
        code: "QUESTIONS_OPEN",
      });
      expect(await w.low()).toMatchObject({ asked: { by: "Dao" } });
      // A price of somebody else takes its place.
      await w.save(12_500);
      expect(await w.price(w.fah.as)).toMatchObject({ ok: true });
      expect(await w.low()).toBeUndefined();
    });

    it("counts for it after another approver saved it, or as the only one", async () => {
      const w = await typed("dao");
      await setLimit(w, w.korn.as, 500, 1);
      await w.save(12_500);
      await w.price(w.dao.as);
      expect(await w.low()).toBeUndefined();

      const alone = await typed("dao");
      await alone.world.t.run((ctx) =>
        ctx.db.patch(alone.korn.membershipId, {
          status: "SUSPENDED",
        } as never),
      );
      await alone.save(12_500);
      await alone.price(alone.dao.as);
      const seen = await alone.read(alone.orderId, alone.fah.as);
      expect(seen.questions.map(({ kind }) => kind)).not.toContain("LOW_PRICE");
      expect(seen.profit).toMatchObject({ under: false, limitBps: 500 });
    });
  });
});

describe("the discount for paying early", () => {
  /** 4.20 at a cost of 3.4440: 18%, and 8.9% after 10% for paying early. */
  const EARLY = { ...TERMS, earlyBps: 1_000, earlyDays: 7 };

  it("counts for the limit, and not in the profit that is shown", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const finish = async (from: At, terms: object, reason?: string) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...(await w.priceArgs(from)),
          terms: terms as typeof TERMS,
          ...(reason ? { reason } : {}),
        }),
      );
    expect(await finish(cost, EARLY)).toEqual(NEEDS_YES);
    const ask = saved({ ok: true, value: await finish(cost, EARLY, REASON) });
    expect(await see(w.korn.as, ask.quotationId)).toMatchObject({
      status: "TO_APPROVE",
      offer: { terms: EARLY, money: { netSatang: 5_040_000 } },
      profit: { profitSatang: 907_200, marginBps: 1_800, under: true },
    });
    const yes = saved(
      await w.korn.as.mutation(sales.approvals.answer, {
        ...w.at(ask),
        yes: true,
      }),
    );
    // The yes was for this discount. The days of it are only words.
    const back = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(yes)),
    );
    expect(await finish(back, { ...EARLY, earlyBps: 1_100 })).toEqual(
      NEEDS_YES,
    );
    expect(await finish(back, { ...EARLY, earlyDays: 10 })).toMatchObject({
      status: "READY",
    });
  });

  it("counts in an order that has it from its quotation", async () => {
    const w = await orderWorld();
    const box = await w.product("RWS-EARLY", "Early box");
    const order = await w.fromQuotation(
      await w.accepted([
        {
          productId: box,
          text: "Early box",
          amount: 10_000,
          eachSatang: 420,
          costE4: 34_440,
        },
      ]),
    );
    // As one that was accepted with the discount, with a yes.
    await w.world.t.run(async (ctx) => {
      for (const table of ["salesOrderSums", "salesQuotationVersions"] as const)
        for (const { _id, terms } of await ctx.db.query(table).collect())
          await ctx.db.patch(_id, { terms: { ...terms, earlyBps: 1_000 } });
    });
    const now = await w.read(order.orderId, w.korn.as);
    expect(now.profit).toMatchObject({ marginBps: 1_800, under: true });
    const save = async (amount: number) =>
      allowed(
        await w.nok.as.mutation(sales.orders.save, {
          ...w.atOrder(await w.read(order.orderId)),
          lines: [
            {
              no: 1,
              kind: "PRODUCT",
              productId: box,
              text: "Early box",
              unit: now.lines[0]!.unit,
              quantity: pieces(amount),
              deliveries: [],
            },
          ],
        }),
      );
    await save(10_001);
    expect((await w.read(order.orderId, w.korn.as)).questions).toMatchObject([
      { kind: "LOW_PRICE" },
    ]);
    // As it was quoted it had its yes.
    await save(10_000);
    expect((await w.read(order.orderId, w.korn.as)).questions).toEqual([]);
  });
});
