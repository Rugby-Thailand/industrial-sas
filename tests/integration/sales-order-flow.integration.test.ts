import { describe, expect, it, vi } from "vitest";

import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales, saved } from "../fixtures/sales-world";

vi.mock("../../convex/lib/requestCaller", () => ({
  requestCaller: async () => ({ ip: "203.0.113.7", userAgent: "Safari" }),
}));

const kinds = (order: Awaited<ReturnType<OrderWorld["read"]>>) =>
  order.questions.map(({ kind }) => kind);

describe("Rayong: another price, another day and an item that was not quoted", () => {
  it("asks three questions, one of each role", async () => {
    const w = await orderWorld();
    const { orderId } = await w.rayong();
    const order = await w.read(orderId);
    expect(order).toMatchObject({
      number: "SO-0001",
      status: "CHECK",
      poNumber: "PO-7781",
      offer: {
        said: "Please 4.00 this time",
        // 12,000 × 4.20 + 5,000 × 1.60 with VAT, as long as nobody answers.
        money: { netSatang: 5_840_000, totalSatang: 6_248_800 },
      },
    });
    expect(
      order.questions.map(({ kind, step, state, choices }) => ({
        kind,
        step,
        state,
        choices,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          kind: "PRICE_DIFFERS",
          step: "PRICE",
          state: "NEW",
          choices: ["KEEP"],
        },
        { kind: "NEW_ITEM", step: "CONTACT", state: "NEW", choices: ["KEEP"] },
        { kind: "DAY", step: "PLAN", state: "NEW", choices: ["KEEP"] },
      ]),
    );
    expect(order.questions).toHaveLength(3);
    expect(allowed(await w.confirm({ orderId }))).toMatchObject({
      ok: false,
      code: "QUESTIONS_OPEN",
    });
    expect(await w.jobs()).toHaveLength(0);
  });

  it("waits for the customer when both are kept, and makes two jobs after their yes", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(written)));
    expect((await w.read(written.orderId)).questions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "PRICE_DIFFERS", state: "ASKED" }),
        expect.objectContaining({ kind: "DAY", state: "ASKED" }),
      ]),
    );
    ordered(await w.answer(written, w.fah.as, "price:1", { choice: "KEEP" }));
    ordered(
      await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "KEEP" }),
    );
    const sent = ordered(await w.confirm(written));
    expect(sent.status).toBe("SENT");
    expect(await w.jobs()).toHaveLength(0);
    const waits = await w.read(written.orderId);
    expect(waits).toMatchObject({
      agreement: "WAITING",
      actions: ["agree", "refuse", "startAnyway"],
      differs: {
        prices: [{ line: 1, theirSatang: 400, ourSatang: 420 }],
        days: [
          { line: 1, theirs: day(13), ours: day(15) },
          { line: 2, theirs: day(13), ours: day(15) },
        ],
      },
      offer: { money: { totalSatang: 6_248_800 } },
    });
    const running = ordered(
      await w.nok.as.mutation(sales.ordersConfirm.agree, {
        ...w.atOrder(sent),
        versionNo: 1,
        name: "Khun Malee",
      }),
    );
    expect(running.status).toBe("RUNNING");
    expect(
      (await w.jobs()).map(({ number, ordered: many, deliveryOn, source }) => ({
        number,
        many,
        deliveryOn,
        source,
      })),
    ).toEqual([
      {
        number: "SO-0001-1",
        many: 12_000,
        deliveryOn: day(15),
        source: "ORDER",
      },
      {
        number: "SO-0001-2",
        many: 5_000,
        deliveryOn: day(15),
        source: "ORDER",
      },
    ]);
    expect(await w.read(written.orderId)).toMatchObject({
      agreement: "AGREED",
      agreedBy: "Khun Malee",
      jobs: [{ number: "SO-0001-1" }, { number: "SO-0001-2" }],
    });
  });

  it("starts at once when we take their price and their day", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    ordered(await w.answer(written, w.fah.as, "price:1", { choice: "TAKE" }));
    ordered(
      await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "TAKE" }),
    );
    expect(
      allowed(
        await w.fah.as.query(sales.ordersReads.get, {
          orderId: written.orderId,
        }),
      ),
    ).toMatchObject({
      costs: [
        { line: 1, eachE4: 34_440 },
        { line: 2, eachE4: 10_000 },
      ],
      // 12,000 × (4.00 − 3.444) = 6,672, and 5,000 × 0.60 = 3,000.
      profit: { profitSatang: 967_200, limitBps: 1_200 },
    });
    expect(ordered(await w.confirm(written)).status).toBe("RUNNING");
    expect((await w.jobs()).map((job) => job.deliveryOn)).toEqual([
      day(13),
      day(13),
    ]);
    expect((await w.read(written.orderId)).agreement).toBe("NOT_NEEDED");
  });

  it("asks again on a new version when they say no, and keeps the first", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    await w.answer(written, w.fah.as, "price:1", { choice: "KEEP" });
    await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "TAKE" });
    const sent = ordered(await w.confirm(written));
    const back = ordered(
      await w.nok.as.mutation(sales.ordersConfirm.refuseOrder, {
        ...w.atOrder(sent),
        versionNo: 1,
        message: "4.00 or nothing",
      }),
    );
    expect(back).toMatchObject({ status: "CHECK", versionNo: 2 });
    const now = await w.read(written.orderId);
    // Only what they did not agree to.
    expect(
      now.questions
        .filter(({ state }) => state !== "ANSWERED")
        .map(({ key }) => key),
    ).toEqual(["price:1"]);
    expect(
      allowed(
        await w.nok.as.query(sales.ordersReads.get, {
          orderId: written.orderId,
          versionNo: 1,
        }),
      ),
    ).toMatchObject({
      actions: [],
      questions: [],
      versions: [{ versionNo: 2 }, { confirmed: { way: "LINE", by: "Nok" } }],
      offer: { money: { totalSatang: 6_248_800 } },
    });
    ordered(await w.answer(written, w.fah.as, "price:1", { choice: "TAKE" }));
    expect(ordered(await w.confirm(written)).status).toBe("RUNNING");
  });

  it("can start before they agree, and says so in the history", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    await w.answer(written, w.nok.as, "price:1", { choice: "KEEP" });
    await w.answer(written, w.nok.as, `day:${day(13)}`, { choice: "KEEP" });
    const sent = ordered(await w.confirm(written));
    const started = ordered(
      await w.nok.as.mutation(sales.ordersConfirm.startAnyway, w.atOrder(sent)),
    );
    expect(started.status).toBe("RUNNING");
    expect(await w.jobs()).toHaveLength(2);
    // Their yes can still come.
    ordered(
      await w.nok.as.mutation(sales.ordersConfirm.agree, {
        ...w.atOrder(started),
        versionNo: 1,
      }),
    );
    expect(await w.jobs()).toHaveLength(2);
    const { events } = allowed(
      await w.nok.as.query(sales.ordersReads.history, {
        orderId: written.orderId,
      }),
    );
    expect(events.map(({ kind, by }) => [kind, by]).slice(0, 4)).toEqual([
      ["AGREED", "Nok"],
      ["JOBS_MADE", "Nok"],
      ["STARTED_BEFORE_AGREED", "Nok"],
      ["CONFIRMED", "Nok"],
    ]);
  });
});

/** Two items of a customer, sold to them in one quotation before. */
const bangPu = async (w: OrderWorld) => {
  const customerId = await w.customer("BPE", "Bang Pu Electronics");
  const tray = await w.product("BPE-TRAY", "Tray", { customerId });
  const label = await w.product("BPE-LABEL", "Label", { customerId });
  const item = { text: "Tray", productId: tray, eachSatang: 2_074 };
  return { customerId, tray, label, item };
};

describe("Chonburi: the order is as it was quoted", () => {
  it("asks nothing, and makes one job", async () => {
    const w = await orderWorld();
    const { customerId, item } = await bangPu(w);
    const order = await w.fromQuotation(
      await w.accepted([{ ...item, amount: 3_000, costE4: 150_000 }], {
        customerId,
        terms: { deliveryOn: day(15) },
      }),
    );
    expect(await w.read(order.orderId)).toMatchObject({
      questions: [],
      offer: { money: { totalSatang: 6_657_540 } },
    });
    expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
    expect(await w.jobs()).toMatchObject([
      { ordered: 3_000, perPallet: 1_000, deliveryOn: day(15), customerId },
    ]);
  });
});

it.each([
  ["Nok", "Nok"],
  ["nok@example.com", undefined],
])("confirms as %s with %s on the paper", async (displayName, sentBy) => {
  const w = await orderWorld();
  await w.world.t.run((ctx) => ctx.db.patch(w.nok.userId, { displayName }));
  const { customerId, item } = await bangPu(w);
  const order = await w.fromQuotation(
    await w.accepted([{ ...item, amount: 3_000, costE4: 150_000 }], {
      customerId,
      terms: { deliveryOn: day(15) },
    }),
  );
  ordered(await w.confirm(order));
  const { paper } = (await w.read(order.orderId)).offer!;
  expect(paper.date).toBeDefined();
  expect(paper.sentBy).toBe(sentBy);
});

describe("Bang Pu: typed, with a part that has no day", () => {
  it("fills in no day, and keeps the second job without one", async () => {
    const w = await orderWorld();
    const { customerId, tray, label, item } = await bangPu(w);
    await w.quoted(
      [
        { ...item, amount: 2_000, costE4: 150_000 },
        {
          productId: label,
          text: "Label",
          amount: 8_000,
          eachSatang: 160,
          costE4: 10_000,
        },
      ],
      { customerId },
    );
    expect(
      allowed(
        await w.nok.as.query(sales.ordersReads.known, {
          customerId,
          today: day(0),
        }),
      ),
    ).toMatchObject([
      { text: "Tray", paysSatang: 2_074, ask: false },
      { text: "Label", paysSatang: 160, ask: false },
    ]);
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId,
        cameBy: "PHONE",
        lines: [
          {
            kind: "PRODUCT",
            productId: tray,
            text: "Tray",
            unit: "ใบ",
            quantity: pieces(2_000),
            deliveries: [{ quantity: pieces(2_000), wantedOn: day(15) }],
          },
          {
            kind: "PRODUCT",
            productId: label,
            text: "Label",
            unit: "ใบ",
            quantity: pieces(8_000),
            deliveries: [],
          },
        ],
      }),
    );
    expect(await w.read(order.orderId)).toMatchObject({
      questions: [],
      lines: [{}, { later: pieces(8), deliveries: [] }].map((line, index) =>
        index === 0 ? line : { ...line, later: { units: 8_000, scale: 0 } },
      ),
      offer: { money: { totalSatang: 5_807_960 } },
    });
    expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
    const { jobs } = await w.read(order.orderId);
    expect(jobs).toMatchObject([
      { line: 1, pieces: 2_000, deliveryOn: day(15) },
      { line: 2, pieces: 8_000, deliveryOn: null },
    ]);
    // The way back.
    for (const job of await w.jobs()) expect(job.orderId).toBe(order.orderId);
  });
});

describe("what a quotation gives to its order", () => {
  it("makes one order of it, and gives it back when the order is dropped", async () => {
    const w = await orderWorld();
    const { customerId, item } = await bangPu(w);
    const quotation = await w.accepted(
      [{ ...item, amount: 3_000, costE4: 150_000 }],
      { customerId, terms: { depositBps: 3_000 } },
    );
    const args = w.at(quotation);
    const first = ordered(
      await w.nok.as.mutation(sales.orders.fromQuotation, args),
    );
    // A double tap, and a second person with the old page.
    expect(
      ordered(await w.nok.as.mutation(sales.orders.fromQuotation, args)),
    ).toMatchObject({ orderId: first.orderId, replayed: true });
    expect(
      allowed(
        await w.nok.as.mutation(sales.orders.fromQuotation, w.at(quotation)),
      ),
    ).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    const order = await w.read(first.orderId);
    // No day was promised, so there is none.
    expect(order.lines[0]).toMatchObject({
      deliveries: [],
      later: pieces(3_000),
    });
    expect(order.offer).toMatchObject({
      terms: { depositBps: 3_000 },
      money: { depositSatang: 1_997_262 },
    });
    const { quotationId } = quotation;
    const ofQuotation = async () =>
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))!;
    expect(await ofQuotation()).toMatchObject({
      status: "ORDERED",
      orderId: first.orderId,
      actions: [],
    });
    ordered(await w.nok.as.mutation(sales.orders.drop, w.atOrder(first)));
    const again = await ofQuotation();
    expect(again).toMatchObject({ status: "ACCEPTED" });
    expect(again).not.toHaveProperty("orderId");
    expect(
      ordered(
        await w.nok.as.mutation(
          sales.orders.fromQuotation,
          w.at({ quotationId, revision: again.revision }),
        ),
      ).orderId,
    ).not.toBe(first.orderId);
  });

  it("needs no person of ours behind an answer that came by the link", async () => {
    const w = await orderWorld();
    const { customerId, item } = await bangPu(w);
    const { quotationId } = await w.quoted(
      [{ ...item, amount: 3_000, costE4: 150_000 }],
      { customerId },
    );
    const made = (await w.nok.as.action(sales.links.make, {
      requestId: w.requestId(),
      quotationId,
      linkNo: 1,
    })) as { value: { linkCode: string } };
    const opened = await w.world.t.mutation(sales.customerPage.open, {
      code: made.value.linkCode,
    });
    if (!opened.ok) throw new Error(JSON.stringify(opened));
    const { sentAt } = opened.paper;
    expect(
      await w.world.t.mutation(sales.customerPage.answer, {
        code: made.value.linkCode,
        versionNo: 1,
        sentAt,
        kind: "YES",
        name: "Khun Anan",
        poNumber: "BP-19",
        message: "Before noon please",
      }),
    ).toMatchObject({ ok: true });
    const { revision } = allowed(
      await w.nok.as.query(sales.reads.get, { quotationId }),
    )!;
    const { orderId } = ordered(
      await w.nok.as.mutation(
        sales.orders.fromQuotation,
        w.at({ quotationId, revision }),
      ),
    );
    expect(await w.read(orderId)).toMatchObject({
      poNumber: "BP-19",
      cameBy: "LINK",
      contact: "Nok",
      offer: { said: "Before noon please" },
    });
    // The page still shows the paper, and takes no other answer.
    expect(
      await w.world.t.mutation(sales.customerPage.answer, {
        code: made.value.linkCode,
        versionNo: 1,
        sentAt,
        kind: "NO",
      }),
    ).toMatchObject({ ok: false, code: "STEP_IS_OVER" });
  });

  it("asks about a discount on the whole when the order is another", async () => {
    const w = await orderWorld();
    const { customerId, item } = await bangPu(w);
    const order = await w.fromQuotation(
      await w.accepted([{ ...item, amount: 3_000, costE4: 150_000 }], {
        customerId,
        discount: { kind: "PERCENT", value: 500 },
      }),
    );
    const before = await w.read(order.orderId);
    expect(before.questions).toEqual([]);
    const { no, productId, text, unit, kind } = before.lines[0]!;
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(order),
        lines: [
          {
            no,
            kind,
            productId: productId!,
            text,
            unit,
            quantity: pieces(4_000),
            deliveries: [],
          },
        ],
      }),
    );
    expect(kinds(await w.read(order.orderId))).toEqual(["DISCOUNT"]);
    ordered(
      await w.answer(order, w.fah.as, "discount", {
        choice: "OTHER",
        discount: { kind: "PERCENT", value: 0 },
      }),
    );
    expect((await w.read(order.orderId)).offer?.money.netSatang).toBe(
      8_296_000,
    );
  });

  it("asks for a price again for many more pieces, or an old price", async () => {
    const w = await orderWorld();
    const { customerId, item, tray } = await bangPu(w);
    await w.quoted([{ ...item, amount: 3_000, costE4: 150_000 }], {
      customerId,
    });
    const write = async (many: number) => {
      const { orderId } = ordered(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId,
          lines: [
            {
              kind: "PRODUCT",
              productId: tray,
              text: "Tray",
              unit: "ใบ",
              quantity: pieces(many),
              deliveries: [],
            },
          ],
        }),
      );
      return await w.read(orderId);
    };
    expect(kinds(await write(5_999))).toEqual([]);
    const many = await write(6_000);
    expect(many.questions).toMatchObject([
      {
        kind: "PRICE_NEEDED",
        price: { ourSatang: 2_074, from: { kind: "QUOTATION" } },
      },
    ]);
    // Customer contact cannot say a price.
    expect(
      allowed(
        await w.answer(many, w.nok.as, "price:1", {
          choice: "OTHER",
          eachSatang: 1_900,
        }),
      ),
    ).toMatchObject({ code: "CHOICE_NOT_YOURS" });
    ordered(
      await w.answer(many, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 1_900,
      }),
    );
    expect((await w.read(many.orderId)).offer).toMatchObject({
      lines: [{ price: { eachSatang: 1_900 }, netSatang: 11_400_000 }],
    });
  });
});

describe("what can be made", () => {
  it("asks which product it is and how many go on a pallet", async () => {
    const w = await orderWorld();
    const loose = await w.product("RWS-LOOSE", "Loose parts", {
      storageFormat: "BOX",
      defaultQuantity: undefined,
    } as never);
    const line = {
      kind: "PRODUCT" as const,
      unit: "ใบ",
      quantity: pieces(40),
      theirSatang: 12_000,
      deliveries: [],
    };
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [
          { ...line, text: "Something new" },
          { ...line, text: "Loose parts", productId: loose },
          { ...line, kind: "TEXT", text: "Delivery" },
        ],
      }),
    );
    const now = await w.read(order.orderId, w.krit.as);
    expect(now.questions).toMatchObject([
      { key: "make:1", reason: "NO_PRODUCT", choices: ["OTHER", "NO_JOB"] },
      { key: "make:2", reason: "NO_PIECES_PER_PALLET" },
    ]);
    expect(
      allowed(
        await w.krit.as.query(sales.ordersReads.products, {
          customerId: w.customerId,
        }),
      ).products,
    ).toMatchObject([{ productId: loose, perPallet: null }]);
    for (const key of ["price:1", "price:2", "price:3"])
      ordered(await w.answer(order, w.fah.as, key, { choice: "TAKE" }));
    expect(
      allowed(await w.answer(order, w.krit.as, "make:2", { choice: "OTHER" })),
    ).toMatchObject({ code: "FIELD_INVALID", field: "perPallet" });
    ordered(
      await w.answer(order, w.krit.as, "make:2", {
        choice: "OTHER",
        perPallet: 20,
      }),
    );
    ordered(await w.answer(order, w.krit.as, "make:1", { choice: "NO_JOB" }));
    expect((await w.read(order.orderId)).offer?.money.totalSatang).toBe(
      3 * 513_600,
    );
    expect(ordered(await w.confirm(order)).status).toBe("RUNNING");
    expect(await w.jobs()).toMatchObject([
      { productId: loose, ordered: 40, perPallet: 20 },
    ]);
  });

  it("makes all jobs of an order or none", async () => {
    const w = await orderWorld();
    const { customerId, tray, label, item } = await bangPu(w);
    await w.quoted(
      [
        { ...item, amount: 2_000, costE4: 150_000 },
        {
          productId: label,
          text: "Label",
          amount: 8_000,
          eachSatang: 160,
          costE4: 10_000,
        },
      ],
      { customerId },
    );
    const line = { kind: "PRODUCT" as const, unit: "ใบ" };
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId,
        lines: [
          {
            ...line,
            productId: tray,
            text: "Tray",
            quantity: pieces(2_000),
            deliveries: [],
          },
          {
            ...line,
            productId: label,
            text: "Label",
            quantity: pieces(8_000),
            // No job can be for a day so far away.
            deliveries: [{ quantity: pieces(8_000), wantedOn: "2090-01-01" }],
          },
        ],
      }),
    );
    expect(allowed(await w.confirm(order))).toEqual({
      ok: false,
      code: "JOB_NOT_POSSIBLE",
      field: "lines.1",
      reason: "DATE_INVALID",
    });
    expect(await w.jobs()).toHaveLength(0);
    expect(await w.read(order.orderId)).toMatchObject({
      status: "CHECK",
      versions: [{ versionNo: 1 }],
      jobs: [],
    });
  });

  it("asks again when a product is taken out of use before it is confirmed", async () => {
    const w = await orderWorld();
    const { customerId, tray, item } = await bangPu(w);
    const order = await w.fromQuotation(
      await w.accepted([{ ...item, amount: 3_000, costE4: 150_000 }], {
        customerId,
      }),
    );
    await w.world.t.run((ctx) => ctx.db.patch(tray, { status: "ARCHIVED" }));
    expect(allowed(await w.confirm(order))).toMatchObject({
      code: "QUESTIONS_OPEN",
    });
    expect(kinds(await w.read(order.orderId))).toEqual(["MAKE"]);
    expect(await w.jobs()).toHaveLength(0);
  });

  it("says in the history why it is asked how to make items, when that is one thing", async () => {
    const w = await orderWorld();
    const loose = await w.product("BPT-LOOSE", "Loose", {
      storageFormat: "BOX",
      defaultQuantity: undefined,
    } as never);
    const line = (text: string, productId?: typeof loose) => ({
      kind: "PRODUCT" as const,
      text,
      unit: "ใบ",
      quantity: pieces(10),
      theirSatang: 500,
      deliveries: [],
      ...(productId ? { productId } : {}),
    });
    const asked = async (lines: readonly ReturnType<typeof line>[]) => {
      const order = ordered(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          lines: [...lines],
        }),
      );
      ordered(
        await w.nok.as.mutation(sales.ordersQuestions.ask, {
          requestId: w.requestId(),
          orderId: order.orderId,
        }),
      );
      const { events } = allowed(
        await w.nok.as.query(sales.ordersReads.history, {
          orderId: order.orderId,
        }),
      );
      const event = events.find(({ question }) => question === "MAKE");
      return [event?.item, event?.reason];
    };
    expect(await asked([line("Loose", loose)])).toEqual([
      "Loose",
      "NO_PIECES_PER_PALLET",
    ]);
    expect(await asked([line("Tray"), line("Lid")])).toEqual([
      undefined,
      "NO_PRODUCT",
    ]);
    expect(await asked([line("Loose", loose), line("Lid")])).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("two people at the same time", () => {
  it("keeps both answers, and only one of two to the same question", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    const { questions } = await w.read(written.orderId);
    const of = (key: string) => ({
      ...w.on(written),
      key,
      expectedRevision: questions.find((one) => one.key === key)!.revision,
    });
    const price = of("price:1");
    const date = of(`day:${day(13)}`);
    // Both looked at the same page.
    ordered(
      await w.fah.as.mutation(sales.ordersQuestions.answer, {
        ...price,
        choice: "KEEP",
      }),
    );
    ordered(
      await w.krit.as.mutation(sales.ordersQuestions.answer, {
        ...date,
        choice: "TAKE",
      }),
    );
    expect(
      allowed(
        await w.nok.as.mutation(sales.ordersQuestions.answer, {
          ...date,
          requestId: w.requestId(),
          choice: "KEEP",
        }),
      ),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT", changedBy: "Krit" });
    // The same tap again.
    expect(
      ordered(
        await w.krit.as.mutation(sales.ordersQuestions.answer, {
          ...date,
          choice: "TAKE",
        }),
      ).replayed,
    ).toBe(true);
    const now = await w.read(written.orderId);
    expect(
      now.questions.map(({ key, answer }) => [key, answer?.choice]),
    ).toEqual(
      expect.arrayContaining([
        ["price:1", "KEEP"],
        [`day:${day(13)}`, "TAKE"],
        ["price:2", undefined],
      ]),
    );
    // The open page of Customer contact is still good to save.
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(written),
        poNumber: "PO-7781-A",
        lines: written.lines.map((line, index) => ({
          ...line,
          no: index + 1,
          deliveries: line.deliveries.map((one) => ({ ...one, no: index + 1 })),
        })),
      }),
    );
    expect(
      (await w.read(written.orderId)).questions.filter(
        ({ state }) => state === "ANSWERED",
      ),
    ).toHaveLength(2);
  });

  it("refuses a stale save, a stale confirm and a second confirm", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    const save = (as = w.nok.as) =>
      as.mutation(sales.orders.save, { ...w.atOrder(written), lines: [] });
    ordered(await save());
    expect(allowed(await save(w.office.as))).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
      changedBy: "Nok",
    });

    const x = await orderWorld();
    const { customerId, item } = await bangPu(x);
    const order = await x.fromQuotation(
      await x.accepted([{ ...item, amount: 3_000, costE4: 150_000 }], {
        customerId,
      }),
    );
    const { revision, answers } = await x.read(order.orderId);
    const confirm = {
      ...x.atOrder({ ...order, revision, answers }),
      expectedAnswers: answers + 1,
      way: "PRINT" as const,
    };
    expect(
      allowed(await x.nok.as.mutation(sales.ordersConfirm.confirm, confirm)),
    ).toMatchObject({ code: "VERSION_CONFLICT", field: "answers" });
    const good = {
      ...confirm,
      requestId: x.requestId(),
      expectedAnswers: answers,
    };
    ordered(await x.nok.as.mutation(sales.ordersConfirm.confirm, good));
    expect(
      ordered(await x.nok.as.mutation(sales.ordersConfirm.confirm, good))
        .replayed,
    ).toBe(true);
    expect(
      allowed(
        await x.nok.as.mutation(sales.ordersConfirm.confirm, {
          ...good,
          requestId: x.requestId(),
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await x.jobs()).toHaveLength(1);
  });

  it("asks a question again when what it was about changes", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    ordered(await w.answer(written, w.fah.as, "price:1", { choice: "TAKE" }));
    const line = { ...written.lines[0]!, theirSatang: 390 };
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(written),
        lines: [line],
      }),
    );
    const { questions } = await w.read(written.orderId);
    expect(questions.find(({ key }) => key === "price:1")).toMatchObject({
      state: "NEW",
      price: { theirSatang: 390, ourSatang: 420 },
    });
  });
});

describe("what Customer contact writes", () => {
  it("refuses what cannot be, and names the place", async () => {
    const w = await orderWorld();
    const line = {
      kind: "TEXT" as const,
      text: "Repair",
      unit: "งาน",
      quantity: pieces(10),
      deliveries: [] as {
        quantity: ReturnType<typeof pieces>;
        wantedOn?: string;
      }[],
    };
    const create = async (more: Partial<typeof line> & { productId?: never }) =>
      allowed(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          lines: [{ ...line, ...more }],
        }),
      );
    expect(await create({ text: " " })).toMatchObject({
      field: "lines.0.text",
    });
    expect(await create({ quantity: pieces(0) })).toMatchObject({
      field: "lines.0.quantity",
    });
    expect(
      await create({
        deliveries: [{ quantity: pieces(6) }, { quantity: pieces(5) }],
      }),
    ).toMatchObject({ code: "MORE_THAN_ORDERED" });
    expect(
      await create({
        deliveries: [{ quantity: pieces(5), wantedOn: "2027-02-30" }],
      }),
    ).toMatchObject({ field: "lines.0.deliveries.0.wantedOn" });
    // Nobody else's product.
    const theirs = await w.product("X", "X", {
      customerId: await w.customer("OTH", "Other"),
    });
    expect(
      allowed(
        await w.nok.as.mutation(sales.orders.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          lines: [{ ...line, kind: "PRODUCT", productId: theirs }],
        }),
      ),
    ).toMatchObject({ field: "lines.0.productId" });
  });

  it("finds an order by our number, theirs, or the customer", async () => {
    const w = await orderWorld();
    const { orderId } = await w.rayong();
    for (const text of ["SO-0001", "1", "po-77", "Rayong"])
      expect(
        allowed(await w.nok.as.query(sales.ordersReads.find, { text })),
      ).toMatchObject([{ orderId }]);
  });

  it("asks about all days, and the Planner moves one", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.askDays, w.on(written)),
    );
    ordered(
      await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "TAKE" }),
    );
    ordered(
      await w.answer(written, w.krit.as, "days", {
        choice: "OTHER",
        days: [{ delivery: 2, on: day(20) }],
      }),
    );
    const now = await w.read(written.orderId);
    expect(now.lines.map(({ deliveries }) => deliveries[0]!.on)).toEqual([
      day(13),
      day(20),
    ]);
    expect(now.differs.days).toMatchObject([
      { delivery: 2, theirs: day(13), ours: day(20) },
    ]);
  });

  it("asks the Price setter for a new price, and takes an answer back", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    ordered(
      await w.nok.as.mutation(sales.ordersQuestions.askNewPrice, {
        ...w.on(written),
        line: 2,
      }),
    );
    const asked = (await w.read(written.orderId)).questions.find(
      ({ key }) => key === "price:2",
    )!;
    expect(asked).toMatchObject({ kind: "PRICE_NEEDED", state: "ASKED" });
    ordered(
      await w.answer(written, w.fah.as, "price:2", {
        choice: "OTHER",
        eachSatang: 150,
      }),
    );
    const { revision } = (await w.read(written.orderId)).questions.find(
      ({ key }) => key === "price:2",
    )!;
    ordered(
      await w.fah.as.mutation(sales.ordersQuestions.reopen, {
        ...w.on(written),
        key: "price:2",
        expectedRevision: revision,
      }),
    );
    const again = await w.read(written.orderId);
    expect(again.questions.find(({ key }) => key === "price:2")?.state).toBe(
      "ASKED",
    );
    // An unanswered price counts for nothing in the sum.
    expect(again.offer?.money.netSatang).toBe(5_040_000);
  });
});

it("keeps the quotation's number and its history", async () => {
  const w = await orderWorld();
  const { customerId, item } = await bangPu(w);
  const quotation = await w.accepted(
    [{ ...item, amount: 3_000, costE4: 150_000 }],
    { customerId },
  );
  const order = await w.fromQuotation(quotation);
  expect((await w.read(order.orderId)).quotation).toMatchObject({
    quotationId: saved({ ok: true, value: quotation }).quotationId,
    number: "QT-0001",
  });
  const { events } = allowed(
    await w.nok.as.query(sales.reads.history, {
      quotationId: quotation.quotationId,
    }),
  );
  expect(events[0]?.kind).toBe("ORDERED");
});
