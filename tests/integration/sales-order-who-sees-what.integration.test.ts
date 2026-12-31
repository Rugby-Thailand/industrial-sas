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
  return {
    get: allowed(await as.query(reads.get, { orderId })),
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
type Step = "written" | "answered" | "sent" | "refused" | "running";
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
