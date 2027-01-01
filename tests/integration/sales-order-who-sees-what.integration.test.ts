import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import { ORDER_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import { expectDenied } from "../fixtures/domain-results";
import {
  day,
  ordered,
  orderWorld,
  pieces,
  type OrderWorld,
} from "../fixtures/order-world";
import { allowed, sales } from "../fixtures/sales-world";

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

type Person = OrderWorld["nok"]["as"];

/** Every key and every number in an answer, however deep. */
function contents(answer: unknown) {
  const keys = new Set<string>();
  const numbers = new Set<number>();
  const walk = (value: unknown) => {
    if (typeof value === "number") numbers.add(value);
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object")
      for (const [key, part] of Object.entries(value)) {
        keys.add(key);
        walk(part);
      }
  };
  walk(answer);
  return { keys, numbers, text: JSON.stringify(answer) };
}

/** Everything one person can read about orders. */
async function readAll(w: OrderWorld, as: Person, orderId: Id<"salesOrders">) {
  const reads = sales.ordersReads;
  const list = async (group: "OPEN" | "RUNNING" | "DONE") =>
    allowed(await as.query(reads.list, { group, pageSize: 50 }));
  const get = allowed(await as.query(reads.get, { orderId }));
  return {
    get,
    change: get?.change
      ? allowed(
          await as.query(reads.get, {
            orderId,
            versionNo: get.change.versionNo,
          }),
        )
      : null,
    work: allowed(
      await as.query(sales.ordersChange.work, { orderId, today: day(0) }),
    ),
    rest: allowed(await as.query(sales.ordersClose.rest, { orderId })),
    first: allowed(await as.query(reads.get, { orderId, versionNo: 1 })),
    history: allowed(await as.query(reads.history, { orderId })),
    waiting: allowed(await as.query(reads.waiting, {})),
    open: await list("OPEN"),
    running: await list("RUNNING"),
    done: await list("DONE"),
    found: allowed(await as.query(reads.find, { text: "SO-" })),
    count: allowed(await as.query(reads.waitingCount, {})),
    products: allowed(
      await as.query(reads.products, { customerId: w.customerId }),
    ),
    people: allowed(await as.query(reads.people, { at: Date.now() })),
    follow: allowed(await as.query(sales.ordersFollow.get, { orderId })),
    stock: allowed(
      await as.query(sales.ordersFollow.stock, {
        productIds: (
          await w.world.t.run((ctx) =>
            ctx.db.query("finishedGoodsProducts").collect(),
          )
        ).map(({ _id }) => _id),
        today: day(0),
      }),
    ),
    places: allowed(
      await as.query(sales.ordersFollow.places, { customerId: w.customerId }),
    ),
    waitsOnly: allowed(
      await as.query(reads.list, {
        group: "RUNNING",
        pageSize: 50,
        onlyWaits: true,
      }),
    ),
    reminder: allowed(await as.query(sales.settings.reminder, {})),
  };
}

/** What a cost, a profit or a price is called, and what they are here. */
const PROFIT_KEYS = [
  "costs",
  "eachE4",
  "extras",
  "profit",
  "costSatang",
  "baseSatang",
  "profitSatang",
  "marginBps",
  "limitBps",
  "under",
  "linesWithoutCost",
  // Why a low price is asked, and that it is theirs.
  "replaced",
  "own",
];
const PROFIT_NUMBERS = [
  34_440, 10_000, 4_132_800, 4_632_800, 1_207_200, 967_200, 1_200,
];
const PRICE_KEYS = [
  "offer",
  "price",
  "prices",
  "eachSatang",
  "theirSatang",
  "ourSatang",
  "known",
  "madeFor",
  "money",
  "totalSatang",
  "netSatang",
  "discount",
  "terms",
  "paper",
  "said",
  "files",
];
const PRICE_NUMBERS = [
  400, 420, 160, 4_800_000, 5_040_000, 5_840_000, 6_248_800, 5_600_000,
];
const WORDS = ["4.00", "Please", "price list", "PRICE_DIFFERS", "NEW_ITEM"];

function expectWithout(
  answer: unknown,
  keys: readonly string[],
  numbers: readonly number[],
) {
  const found = contents(answer);
  expect(keys.filter((key) => found.keys.has(key))).toEqual([]);
  expect(numbers.filter((number) => found.numbers.has(number))).toEqual([]);
  return found;
}

/** The order of Rayong at every step, each in a world of its own. */
type Step =
  "written" | "answered" | "sent" | "refused" | "running" | "calledOff";
const STEPS: Record<Step, (w: OrderWorld) => Promise<Id<"salesOrders">>> = {
  written: async (w: OrderWorld) => {
    const { orderId } = await w.rayong();
    return orderId;
  },
  answered: async (w: OrderWorld) => {
    const written = await w.rayong();
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(written)));
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    ordered(await w.answer(written, w.fah.as, "price:1", { choice: "KEEP" }));
    ordered(
      await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "KEEP" }),
    );
    return written.orderId;
  },
  sent: async (w: OrderWorld) => {
    const orderId = await STEPS.answered(w);
    ordered(await w.confirm({ orderId }));
    return orderId;
  },
  refused: async (w: OrderWorld) => {
    const orderId = await STEPS.sent(w);
    ordered(
      await w.nok.as.mutation(sales.ordersConfirm.refuseOrder, {
        ...w.atOrder(await w.read(orderId)),
        versionNo: 1,
        message: "Please 4.00",
      }),
    );
    return orderId;
  },
  running: async (w: OrderWorld) => {
    const orderId = await STEPS.sent(w);
    ordered(
      await w.nok.as.mutation(
        sales.ordersConfirm.startAnyway,
        w.atOrder(await w.read(orderId)),
      ),
    );
    return orderId;
  },
  /** The Planner is asked for 2,000 of what waits, and 1,000 go already. */
  calledOff: async (w: OrderWorld) => {
    const { orderId, lines } = await w.rayong();
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(await w.read(orderId)),
        said: "Please 4.00 this time",
        lines: [
          lines[0]!,
          {
            ...lines[1]!,
            no: 2,
            deliveries: [{ quantity: pieces(1_000), wantedOn: day(13) }],
          },
        ],
      }),
    );
    await w.answer({ orderId }, w.nok.as, "price:2", { choice: "KEEP" });
    ordered(
      await w.answer({ orderId }, w.fah.as, "price:1", { choice: "KEEP" }),
    );
    ordered(
      await w.answer({ orderId }, w.krit.as, `day:${day(13)}`, {
        choice: "TAKE",
      }),
    );
    ordered(await w.confirm({ orderId }));
    ordered(
      await w.nok.as.mutation(
        sales.ordersConfirm.startAnyway,
        w.atOrder(await w.read(orderId)),
      ),
    );
    for (const [quantity, answer] of [
      [1_000, true],
      [2_000, false],
    ] as const) {
      const sent = ordered(
        await w.nok.as.mutation(sales.ordersSends.send, {
          ...w.atOrder(await w.read(orderId)),
          line: 2,
          quantity: pieces(quantity),
          on: day(20),
        }),
      );
      if (answer)
        ordered(await w.answer(sent, w.krit.as, "send:1", { choice: "TAKE" }));
    }
    return orderId;
  },
};
const NAMES = Object.keys(STEPS) as Step[];

describe.each(NAMES)("an order that is %s", (name) => {
  it("has no price, cost or profit for the Planner, in no answer", async () => {
    const w = await orderWorld();
    const orderId = await STEPS[name](w);
    const all = await readAll(w, w.krit.as, orderId);
    const { text } = expectWithout(
      all,
      [...PRICE_KEYS, ...PROFIT_KEYS],
      [...PRICE_NUMBERS, ...PROFIT_NUMBERS],
    );
    expect(WORDS.filter((word) => text.includes(word))).toEqual([]);
    // They do get what they plan with.
    expect(all.get).toMatchObject({
      lines: [
        { quantity: pieces(12_000), deliveries: [{ wantedOn: day(13) }] },
        { quantity: pieces(5_000) },
      ],
    });
    expect(all.found).toHaveLength(1);
  });

  it("has no cost or profit for Customer contact", async () => {
    const w = await orderWorld();
    const orderId = await STEPS[name](w);
    const all = await readAll(w, w.nok.as, orderId);
    expectWithout(all, PROFIT_KEYS, PROFIT_NUMBERS);
    expect(all.get?.offer?.money.totalSatang).toBe(6_248_800);
    expectWithout(
      allowed(
        await w.nok.as.query(sales.ordersReads.known, {
          customerId: w.customerId,
          today: day(0),
        }),
      ),
      PROFIT_KEYS,
      PROFIT_NUMBERS,
    );
  });

  it("is whole for the Price setter and the Price approver", async () => {
    const w = await orderWorld();
    const orderId = await STEPS[name](w);
    for (const as of [w.fah.as, w.korn.as])
      expect((await readAll(w, as, orderId)).get).toMatchObject({
        offer: { money: {} },
        costs: [{ eachE4: 34_440 }, { eachE4: 10_000 }],
        // 58,400 less 41,328 and 5,000.
        profit: { profitSatang: 1_207_200 },
      });
  });

  it("is not there for another organization, or without a right", async () => {
    const w = await orderWorld();
    const orderId = await STEPS[name](w);
    const elsewhere = await readAll(w, w.other, orderId);
    expect(elsewhere).toMatchObject({
      get: null,
      first: null,
      history: { events: [] },
      waiting: { orders: [], more: false },
      open: { orders: [] },
      running: { orders: [] },
      done: { orders: [] },
      found: [],
      count: { count: 0, more: false },
      products: { products: [], more: false },
      follow: null,
      stock: [],
      places: [],
      waitsOnly: { orders: [] },
    });
    for (const as of [w.admin, w.beam.as]) {
      const reads = sales.ordersReads;
      expectDenied(await as.query(reads.get, { orderId }));
      expectDenied(await as.query(reads.history, { orderId }));
      expectDenied(await as.query(reads.waiting, {}));
      expectDenied(await as.query(reads.waitingCount, {}));
      expectDenied(await as.query(reads.find, { text: "SO-" }));
      expectDenied(await as.query(reads.list, { group: "OPEN", pageSize: 5 }));
      expectDenied(await as.query(reads.people, { at: Date.now() }));
      const { ordersFollow } = sales;
      expectDenied(await as.query(ordersFollow.get, { orderId }));
      expectDenied(
        await as.query(ordersFollow.stock, { productIds: [], today: day(0) }),
      );
      expectDenied(
        await as.query(ordersFollow.places, { customerId: w.customerId }),
      );
      expectDenied(await as.query(sales.settings.reminder, {}));
      expectDenied(
        await as.query(reads.products, { customerId: w.customerId }),
      );
      expectDenied(
        await as.query(reads.known, {
          customerId: w.customerId,
          today: day(0),
        }),
      );
    }
  });
});

/** Bang Na Bakery over its credit limit, then with a deposit. */
const overCredit = async (w: OrderWorld) => {
  const order = await w.bakery();
  ordered(
    await w.answer(order, w.fah.as, "price:1", {
      choice: "OTHER",
      eachSatang: 290,
    }),
  );
  ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(order)));
  return order.orderId;
};
const onDeposit = async (w: OrderWorld) => {
  const orderId = await overCredit(w);
  ordered(
    await w.answer({ orderId }, w.nok.as, "credit", { choice: "DEPOSIT" }),
  );
  ordered(await w.confirm({ orderId }));
  return orderId;
};
const came = async (
  w: OrderWorld,
  orderId: Id<"salesOrders">,
  amountSatang: number,
) =>
  ordered(
    await w.nok.as.mutation(sales.ordersDeposit.came, {
      ...w.atOrder(await w.read(orderId)),
      amountSatang,
      on: day(0),
      way: "TRANSFER",
      note: "KBank 4.00",
    }),
  );
const SUMS_STEPS = {
  "over the credit limit": overCredit,
  "that will wait for a deposit": async (w: OrderWorld) => {
    const orderId = await overCredit(w);
    ordered(
      await w.answer({ orderId }, w.nok.as, "credit", { choice: "DEPOSIT" }),
    );
    expect(await w.read(orderId)).toMatchObject({ depositFirst: true });
    return orderId;
  },
  "waiting for a deposit": onDeposit,
  "waiting for a yes for less": async (w: OrderWorld) => {
    const orderId = await onDeposit(w);
    await came(w, orderId, 4_000_000);
    ordered(
      await w.nok.as.mutation(sales.ordersDeposit.askLess, {
        ...w.atOrder(await w.read(orderId)),
        reason: "Please, 40,000 came",
      }),
    );
    return orderId;
  },
  "running with its deposit": async (w: OrderWorld) => {
    const orderId = await onDeposit(w);
    await came(w, orderId, 5_585_400);
    return orderId;
  },
};
const CREDIT_KEYS = [
  "credit",
  "limitSatang",
  "owedSatang",
  "overSatang",
  "deposit",
  "dueSatang",
  "cameSatang",
  "amountSatang",
  "depositBps",
  "depositFirst",
  "mayStart",
];
const CREDIT_NUMBERS = [
  20_000_000, 4_500_000, 18_618_000, 3_118_000, 5_585_400, 4_000_000, 3_000,
  290, 310, 17_400_000,
];

describe.each(Object.entries(SUMS_STEPS))("an order %s", (_name, step) => {
  it("tells the Planner that it waits, and no number", async () => {
    const w = await orderWorld();
    const orderId = await step(w);
    const all = await readAll(w, w.krit.as, orderId);
    const { text } = expectWithout(
      all,
      [...PRICE_KEYS, ...PROFIT_KEYS, ...CREDIT_KEYS],
      [...CREDIT_NUMBERS, 24_500],
    );
    for (const word of ["CREDIT", "KBank", "Please", "LESS_DEPOSIT"])
      expect(text).not.toContain(word);
    expect(all.get?.status).toBe((await w.read(orderId)).status);
  });

  it("tells Customer contact the credit, and no cost or profit", async () => {
    const w = await orderWorld();
    const orderId = await step(w);
    const all = await readAll(w, w.nok.as, orderId);
    expectWithout(all, PROFIT_KEYS, [24_500, 1_200]);
    expect(all.get).toMatchObject({
      offer: { money: { totalSatang: 18_618_000 } },
      questions: [{ kind: "CREDIT", credit: { overSatang: 3_118_000 } }, {}],
    });
  });

  it("is not there for another organization", async () => {
    const w = await orderWorld();
    const orderId = await step(w);
    const all = await readAll(w, w.other, orderId);
    expect(all).toMatchObject({ get: null, history: { events: [] } });
    const at = w.atOrder(await w.read(orderId));
    const { came: write, askLess } = sales.ordersDeposit;
    for (const refused of [
      await w.other.mutation(askLess, at),
      await w.other.mutation(write, {
        ...at,
        requestId: w.requestId(),
        amountSatang: 1,
        on: day(0),
        way: "CASH",
      }),
    ])
      expect(allowed(refused).ok).toBe(false);
  });
});

/** The running order of Rayong with 13,000 at 4.10, then without the rest. */
const changedTo = async (w: OrderWorld) => {
  const orderId = await STEPS.running(w);
  const { lines } = await w.read(orderId);
  ordered(
    await w.nok.as.mutation(sales.ordersChange.start, {
      ...w.atOrder(await w.read(orderId)),
      said: "Please 4.10",
      lines: lines.map(
        ({ no, kind, productId, text, unit, quantity, deliveries }) => ({
          ...{ no, kind, text, unit },
          ...(productId ? { productId } : {}),
          quantity: no === 1 ? pieces(13_000) : quantity,
          ...(no === 1 ? { theirSatang: 410 } : {}),
          deliveries: deliveries.map((one) => ({
            no: one.no,
            quantity: one.quantity,
            ...(one.on ? { wantedOn: one.on } : {}),
          })),
        }),
      ),
    }),
  );
  return orderId;
};
const givenUp = async (w: OrderWorld) => {
  const orderId = await changedTo(w);
  ordered(
    await w.nok.as.mutation(
      sales.ordersChange.giveUp,
      w.atOrder(await w.read(orderId)),
    ),
  );
  return orderId;
};
const CHANGE_STEPS = {
  "that is changed": changedTo,
  "of which a change was given up": givenUp,
  "of which one item was closed": async (w: OrderWorld) => {
    const orderId = await STEPS.running(w);
    ordered(
      await w.nok.as.mutation(sales.ordersClose.closeRest, {
        ...w.atOrder(await w.read(orderId)),
        way: "LINE",
        lines: [{ line: 1, here: 0 }],
      }),
    );
    return orderId;
  },
  "that is closed": async (w: OrderWorld) => {
    const orderId = await STEPS.running(w);
    ordered(
      await w.nok.as.mutation(sales.ordersClose.closeRest, {
        ...w.atOrder(await w.read(orderId)),
        way: "LINE",
        lines: [
          { line: 1, here: 0 },
          { line: 2, here: 0 },
        ],
      }),
    );
    return orderId;
  },
};

describe.each(Object.entries(CHANGE_STEPS))("an order %s", (_name, step) => {
  it("has no price for the Planner and no profit for Customer contact", async () => {
    const w = await orderWorld();
    const orderId = await step(w);
    const planner = await readAll(w, w.krit.as, orderId);
    const { text } = expectWithout(
      planner,
      [...PRICE_KEYS, ...PROFIT_KEYS, ...CREDIT_KEYS],
      [...PRICE_NUMBERS, ...PROFIT_NUMBERS, 410, 5_330_000],
    );
    expect(
      [...WORDS, "4.10", "LOW_PRICE"].filter((word) => text.includes(word)),
    ).toEqual([]);
    const contact = await readAll(w, w.nok.as, orderId);
    expectWithout(contact, PROFIT_KEYS, PROFIT_NUMBERS);
    // The same order for both, and what happens to the jobs.
    expect(planner.get?.status).toBe(contact.get?.status);
    expect(planner.work).toEqual(contact.work);
    expect(planner.rest).toEqual(contact.rest);
    // That nothing was sent is no money.
    expect(planner.get?.closed).toEqual(contact.get?.closed);
  });

  it("is not there for another organization, or without a right", async () => {
    const w = await orderWorld();
    const orderId = await step(w);
    expect(await readAll(w, w.other, orderId)).toMatchObject({
      get: null,
      change: null,
      work: null,
      rest: null,
      history: { events: [] },
    });
    for (const as of [w.admin, w.beam.as]) {
      expectDenied(
        await as.query(sales.ordersChange.work, { orderId, today: day(0) }),
      );
      expectDenied(await as.query(sales.ordersClose.rest, { orderId }));
    }
    const at = w.atOrder(await w.read(orderId));
    for (const refused of [
      await w.other.mutation(sales.ordersChange.giveUp, at),
      await w.other.mutation(sales.ordersClose.closeRest, {
        ...at,
        requestId: w.requestId(),
        way: "LINE",
        lines: [],
      }),
    ])
      expect(allowed(refused)).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("a price under the limit", () => {
  it("is told to nobody who does not see profit, in no answer", async () => {
    const w = await orderWorld();
    const { orderId, lines } = await w.rayong();
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(await w.read(orderId)),
        lines: [lines[0]!],
      }),
    );
    await w.answer({ orderId }, w.nok.as, `day:${day(13)}`, {
      choice: "KEEP",
    });
    ordered(
      await w.answer({ orderId }, w.fah.as, "price:1", {
        choice: "OTHER",
        eachSatang: 390,
      }),
    );
    const without = async () => {
      for (const as of [w.nok.as, w.krit.as]) {
        const all = await readAll(w, as, orderId);
        const { text } = expectWithout(
          all,
          [...PROFIT_KEYS, "asksLowPrice", "own"],
          PROFIT_NUMBERS,
        );
        // The people of each role are named, whatever the order waits for.
        const { people: _, ...rest } = all;
        for (const word of ["LOW_PRICE", "lowPrice", "LowPrice"])
          expect(text).not.toContain(word);
        expect(JSON.stringify(rest)).not.toContain("Korn");
      }
    };
    await without();
    expect(await readAll(w, w.fah.as, orderId)).toMatchObject({
      get: {
        questions: [{}, { kind: "LOW_PRICE", state: "ASKED" }, {}],
        profit: { under: true },
      },
    });
    ordered(
      await w.answer({ orderId }, w.korn.as, "lowPrice", {
        choice: "REFUSE",
        words: "Not under 4.00",
      }),
    );
    await without();
  });
});

describe("an item that came for one with a known cost", () => {
  it("is asked with its reason, which only who sees profit gets", async () => {
    const w = await orderWorld();
    const { orderId, lines } = await w.rayong();
    // Both go, and the same box comes back in other words.
    ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...w.atOrder(await w.read(orderId)),
        lines: [
          {
            ...{ kind: "TEXT", text: "Mailer box, new", unit: "ใบ" },
            quantity: pieces(12_000),
            deliveries: [{ quantity: pieces(12_000), wantedOn: day(15) }],
          },
        ],
      }),
    );
    expect(lines).toHaveLength(2);
    const { key } = (await w.read(orderId, w.fah.as)).questions.find(
      ({ kind }) => kind === "PRICE_NEEDED",
    )!;
    const price = { choice: "OTHER", eachSatang: 199 } as const;
    ordered(await w.answer({ orderId }, w.fah.as, key, price));
    const check = async () => {
      const planner = await readAll(w, w.krit.as, orderId);
      const contact = await readAll(w, w.nok.as, orderId);
      expectWithout(planner, [...PRICE_KEYS, ...PROFIT_KEYS], [199]);
      expectWithout(contact, PROFIT_KEYS, PROFIT_NUMBERS);
      for (const { people: _, ...all } of [planner, contact])
        for (const word of ["LOW_PRICE", "lowPrice", "Korn"])
          expect(JSON.stringify(all)).not.toContain(word);
    };
    await check();
    for (const as of [w.fah.as, w.korn.as])
      expect((await w.read(orderId, as)).questions).toContainEqual(
        expect.objectContaining({ kind: "LOW_PRICE", replaced: true }),
      );
    ordered(
      await w.answer({ orderId }, w.korn.as, "lowPrice", {
        choice: "REFUSE",
        words: "What does it cost?",
      }),
    );
    await check();
  });

  it("is a known price whose maker is told to nobody", async () => {
    const w = await orderWorld();
    const { orderId } = await w.rayong();
    const rows = await w.world.t.run((ctx) =>
      ctx.db.query("salesOrderPrices").collect(),
    );
    expect(rows[0]!.known?.by).toBe(w.office.userId);
    for (const as of [w.nok.as, w.fah.as, w.korn.as]) {
      const { known } = (await w.read(orderId, as)).offer!.lines[0]!;
      expect(Object.keys(known!).sort()).toEqual(
        ["ask", "eachSatang", "from", "quantity", "quoted"].sort(),
      );
    }
  });
});

describe("the Planner", () => {
  it("cannot do a step of Customer contact, and learns no price from a refusal", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    const at = w.atOrder(written);
    const as = w.krit.as;
    const { orders, ordersConfirm, ordersQuestions, ordersReads } = sales;
    expectDenied(
      await as.mutation(orders.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        lines: [],
      }),
    );
    expectDenied(await as.mutation(orders.save, { ...at, lines: [] }));
    expectDenied(await as.mutation(orders.drop, at));
    expectDenied(
      await as.mutation(ordersConfirm.confirm, {
        ...at,
        expectedAnswers: 0,
        way: "LINE",
      }),
    );
    expectDenied(await as.mutation(ordersConfirm.startAnyway, at));
    expectDenied(
      await as.mutation(ordersConfirm.agree, { ...at, versionNo: 1 }),
    );
    expectDenied(
      await as.mutation(ordersConfirm.refuseOrder, { ...at, versionNo: 1 }),
    );
    expectDenied(
      await as.mutation(sales.ordersSends.send, {
        ...at,
        line: 1,
        quantity: pieces(1),
        on: day(9),
      }),
    );
    expectDenied(
      await as.mutation(sales.ordersSends.takeBack, { ...at, send: 1 }),
    );
    expectDenied(await as.mutation(sales.ordersKept.keep, { ...at, line: 1 }));
    expectDenied(
      await as.mutation(sales.settings.saveReminder, {
        requestId: w.requestId(),
        remindDays: 3,
        expectedVersion: 0,
      }),
    );
    expectDenied(await as.mutation(ordersQuestions.ask, w.on(written)));
    expectDenied(await as.mutation(ordersQuestions.askDays, w.on(written)));
    expectDenied(
      await as.mutation(ordersQuestions.askNewPrice, {
        ...w.on(written),
        line: 1,
      }),
    );
    expectDenied(
      await as.query(ordersReads.known, {
        customerId: w.customerId,
        today: day(0),
      }),
    );
    // A question about a price is not there for them.
    const question = {
      ...w.on(written),
      key: "price:1",
      expectedRevision: 0,
    };
    for (const refused of [
      await as.mutation(ordersQuestions.answer, {
        ...question,
        choice: "TAKE",
      }),
      await as.mutation(ordersQuestions.reopen, question),
    ])
      expect(allowed(refused)).toEqual({ ok: false, code: "QUESTION_IS_GONE" });
    expect(
      (await w.read(written.orderId)).questions.every(
        ({ state }) => state === "NEW",
      ),
    ).toBe(true);
  });

  it("never opens a file of the customer, nor hears of one", async () => {
    const w = await orderWorld();
    const { orderId } = await w.rayong();
    const { ordersFiles } = sales;
    const file = {
      orderId,
      title: "price list 4.00",
      contentType: "application/pdf",
      size: 1_000,
    };
    expectDenied(await w.krit.as.mutation(ordersFiles.start, file));
    const started = allowed(await w.nok.as.mutation(ordersFiles.start, file));
    if (started.status !== "pending") throw new Error(started.status);
    const { documentId } = started;
    ordered(
      await w.nok.as.mutation(ordersFiles.finish, {
        ...w.on({ orderId }),
        documentId,
      }),
    );
    const sign = async (as: Person) =>
      allowed(
        await as.mutation(ordersFiles.sign, {
          orderId,
          documentIds: [documentId],
        }),
      );
    expect(await sign(w.krit.as)).toEqual([]);
    expect(await sign(w.other)).toEqual([]);
    expect(await sign(w.nok.as)).toHaveLength(1);
    expect((await w.read(orderId)).offer?.files).toMatchObject([
      { documentId, title: "price list 4.00", by: "Nok" },
    ]);
    const { text } = contents(await readAll(w, w.krit.as, orderId));
    expect(text).not.toContain("price list");
    expect(text).not.toContain("FILE_ADDED");

    ordered(
      await w.nok.as.mutation(ordersFiles.remove, {
        ...w.on({ orderId }),
        documentId,
      }),
    );
    expect(await sign(w.nok.as)).toEqual([]);
  });

  it("is a role of its own, that no role from before has", () => {
    const holders = DEFAULT_ROLES.filter(({ permissionCodes }) =>
      (permissionCodes as readonly string[]).includes(ORDER_PERMISSION.plan),
    );
    expect(holders.map(({ key }) => key)).toEqual(["SALES_PLANNER"]);
    expect(holders[0]?.permissionCodes).toEqual([ORDER_PERMISSION.plan]);
  });
});

describe("what waits", () => {
  it("goes from person to person, and is in one list only", async () => {
    const w = await orderWorld();
    const written = await w.rayong();
    const waits = async () => {
      const count = async (as: Person) =>
        allowed(await as.query(sales.ordersReads.waiting, {})).orders.length;
      return [
        await count(w.nok.as),
        await count(w.fah.as),
        await count(w.krit.as),
      ];
    };
    const rest = async (as: Person) =>
      allowed(
        await as.query(sales.ordersReads.list, { group: "OPEN", pageSize: 9 }),
      ).orders.length;
    expect(await waits()).toEqual([1, 0, 0]);
    expect([await rest(w.nok.as), await rest(w.krit.as)]).toEqual([0, 1]);
    await w.answer(written, w.nok.as, "price:2", { choice: "KEEP" });
    ordered(await w.nok.as.mutation(sales.ordersQuestions.ask, w.on(written)));
    expect(await waits()).toEqual([0, 1, 1]);
    expect([await rest(w.nok.as), await rest(w.krit.as)]).toEqual([1, 0]);
    await w.answer(written, w.fah.as, "price:1", { choice: "TAKE" });
    expect(await waits()).toEqual([0, 0, 1]);
    await w.answer(written, w.krit.as, `day:${day(13)}`, { choice: "TAKE" });
    // Back with Customer contact, to confirm it.
    expect(await waits()).toEqual([1, 0, 0]);
    ordered(await w.confirm(written));
    expect(await waits()).toEqual([0, 0, 0]);
    expect(
      allowed(
        await w.krit.as.query(sales.ordersReads.list, {
          group: "RUNNING",
          pageSize: 9,
        }),
      ).orders,
    ).toMatchObject([{ number: "SO-0001", status: "RUNNING" }]);
  });

  it("names who has each role", async () => {
    const w = await orderWorld();
    expect(
      allowed(
        await w.krit.as.query(sales.ordersReads.people, { at: Date.now() }),
      ).map(({ step, names }) => [step, [...names].sort()]),
    ).toEqual([
      ["CONTACT", ["Nok", "Office"]],
      ["PRICE", ["Fah", "Office"]],
      ["PLAN", ["Krit"]],
      ["APPROVE", ["Korn"]],
    ]);
  });
});
