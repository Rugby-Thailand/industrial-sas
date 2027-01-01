import { describe, expect, it } from "vitest";

import {
  amountOf,
  choicesFor,
  compareOrder,
  differsOf,
  mayDoOrder,
  ORDER_ACTION_NAMES,
  ORDER_STEPS,
  openSeen,
  orderSeen,
  questionSeen,
  orderWaitsFor,
  paysEach,
  priceAt,
  QUESTION_KINDS,
  QUESTIONS,
  quantityOf,
  questionsBehind,
  type Answer,
  type KnownPrice,
  type LineFacts,
  type OrderFacts,
  type OrderStep,
} from "./orders";
import { ORDER_EVENT_KINDS, orderEventSeen } from "./orderEvents";

const pieces = (units: number) => amountOf({ units, scale: 0 });
const quoted: KnownPrice = {
  eachSatang: 420,
  quantity: { units: 12_000, scale: 0 },
  from: { kind: "QUOTATION", number: "QT-0412" },
  quoted: true,
  ask: false,
};
const line: LineFacts = {
  no: 1,
  amount: pieces(12_000),
  item: ["p1", "ใบ"],
  kind: "PRODUCT",
  product: { id: "box", perPallet: 1_000 },
  known: quoted,
  asksPrice: false,
  deliveries: [],
};
const order = (
  lines: readonly LineFacts[],
  more: Partial<OrderFacts> = {},
): OrderFacts => ({ fromQuotation: true, asksDays: false, lines, ...more });
const NONE = new Map();
/** Compare, give these answers to what it asks, and compare again. */
const answered = (facts: OrderFacts, answers: Record<string, Answer>) => {
  const { questions } = compareOrder(facts, NONE);
  return compareOrder(
    facts,
    new Map(
      questions.map(({ key, basis }) => [key, { basis, answer: answers[key] }]),
    ),
  );
};
const keys = (facts: OrderFacts) =>
  compareOrder(facts, NONE).questions.map(({ key, kind }) => `${key} ${kind}`);

describe("amounts", () => {
  it("compares quantities whatever their decimals", () => {
    expect(amountOf({ units: 15, scale: 1 })).toBe(
      amountOf({ units: 1_500, scale: 3 }),
    );
    expect(quantityOf(1_500)).toEqual({ units: 15, scale: 1 });
    expect(quantityOf(pieces(8_000))).toEqual({ units: 8_000, scale: 0 });
  });

  it("says what they pay for one after the discount of the line", () => {
    const pays = (discount: KnownPrice["discount"]) =>
      paysEach({ eachSatang: 420, discount }, pieces(100));
    expect(pays(undefined)).toBe(420);
    expect(pays({ kind: "EACH", value: 400 })).toBe(400);
    expect(pays({ kind: "PERCENT", value: 1_000 })).toBe(378);
    expect(pays({ kind: "AMOUNT", value: 2_000 })).toBe(400);
    expect(pays({ kind: "AMOUNT", value: 99_999_999 })).toBe(0);
  });

  it("gives fewer pieces their part of a discount in baht, half up", () => {
    const at = (discount: KnownPrice["discount"], units: number) =>
      priceAt({ ...quoted, discount }, pieces(units));
    const part = (value: number, units: number) =>
      at({ kind: "AMOUNT", value }, units).discount?.value;
    expect(part(5_000_000, 12_000)).toBe(5_000_000);
    expect(part(6_000_000, 1_200)).toBe(600_000);
    // 0.5 of a satang is one, and less is none.
    expect([part(1, 6_000), part(1, 5_999), part(3, 6_000)]).toEqual([1, 0, 2]);
    // Larger than a number can hold exactly on the way.
    expect(part(900_000_000_001, 11_999)).toBe(899_925_000_001);
    // It was given for so many, not for more.
    expect(part(5_000_000, 24_000)).toBe(5_000_000);
    for (const discount of [
      undefined,
      { kind: "PERCENT", value: 1_000 },
      { kind: "EACH", value: 400 },
    ] as const)
      expect(at(discount, 100)).toEqual({ eachSatang: 420, discount });
  });
});

describe("what is asked", () => {
  it("is nothing when the order is as it was quoted", () => {
    expect(
      keys(
        order(
          [
            {
              ...line,
              theirSatang: 420,
              deliveries: [
                { no: 1, amount: pieces(6_000), wantedOn: "2027-01-15" },
                { no: 2, amount: pieces(6_000), wantedOn: "2027-03-01" },
              ],
            },
          ],
          { quotedOn: "2027-01-15" },
        ),
      ),
    ).toEqual([]);
  });

  it("is one thing for each difference", () => {
    const last = { ...quoted, quoted: false };
    expect(
      keys(
        order(
          [
            { ...line, theirSatang: 400 },
            { ...line, no: 2, known: undefined, product: undefined },
            { ...line, no: 3, known: last },
            { ...line, no: 4, amount: pieces(24_000) },
            { ...line, no: 5, known: { ...last, ask: true } },
            { ...line, no: 6, asksPrice: true },
            {
              ...line,
              no: 7,
              product: { id: "x", perPallet: null },
              deliveries: [{ no: 1, amount: 1, wantedOn: "2027-01-13" }],
            },
            { ...line, no: 8, kind: "TEXT", product: undefined },
          ],
          { quotedOn: "2027-01-15" },
        ),
      ),
    ).toEqual([
      "price:1 PRICE_DIFFERS",
      "price:2 PRICE_NEEDED",
      "price:3 NEW_ITEM",
      "price:4 PRICE_NEEDED",
      "price:5 PRICE_NEEDED",
      "price:6 PRICE_NEEDED",
      "day:2027-01-13 DAY",
      "make:2 MAKE",
      "make:7 MAKE",
    ]);
    // Without a quotation, what they bought before is not a new item.
    expect(
      keys(order([{ ...line, known: last }], { fromQuotation: false })),
    ).toEqual([]);
  });

  it("asks one day once, and never makes one up", () => {
    const wanted = (no: number, wantedOn?: string) => ({
      ...line,
      no,
      deliveries: [{ no, amount: 1, wantedOn }],
    });
    const facts = order(
      [wanted(1, "2027-01-13"), wanted(2, "2027-01-13"), wanted(3)],
      { quotedOn: "2027-01-15" },
    );
    expect(keys(facts)).toEqual(["day:2027-01-13 DAY"]);
    expect([...compareOrder(facts, NONE).days]).toEqual([
      [1, "2027-01-15"],
      [2, "2027-01-15"],
      [3, undefined],
    ]);
    // The first delivery is later than we promised.
    expect(
      keys(order([wanted(1, "2027-01-20")], { quotedOn: "2027-01-15" })),
    ).toEqual(["day:2027-01-20 DAY"]);
  });
});

describe("an answer", () => {
  const facts = order(
    [
      {
        ...line,
        theirSatang: 400,
        deliveries: [{ no: 1, amount: line.amount, wantedOn: "2027-01-13" }],
      },
    ],
    { quotedOn: "2027-01-15" },
  );

  it("decides the price and the day", () => {
    const day = "day:2027-01-13";
    const of = (price: Answer, when: Answer) => {
      const { open, prices, days } = answered(facts, {
        "price:1": price,
        [day]: when,
      });
      expect(open).toEqual([]);
      return [prices.get(1)?.eachSatang, days.get(1)];
    };
    expect(of({ choice: "TAKE" }, { choice: "TAKE" })).toEqual([
      400,
      "2027-01-13",
    ]);
    expect(of({ choice: "KEEP" }, { choice: "KEEP" })).toEqual([
      420,
      "2027-01-15",
    ]);
    expect(
      of(
        { choice: "OTHER", eachSatang: 410 },
        { choice: "OTHER", on: "2027-01-14" },
      ),
    ).toEqual([410, "2027-01-14"]);
  });

  it("does not count for a changed question", () => {
    const { questions } = compareOrder(facts, NONE);
    const old = new Map(
      questions.map(({ key, basis }) => [
        key,
        { basis, answer: { choice: "TAKE" as const } },
      ]),
    );
    expect(compareOrder(facts, old).open).toEqual([]);
    const changed = {
      ...facts,
      lines: [{ ...facts.lines[0]!, theirSatang: 390 }],
    };
    expect(compareOrder(changed, old).open.map(({ key }) => key)).toEqual([
      "price:1",
    ]);
  });

  it("has no price until somebody says one", () => {
    const unknown = order([{ ...line, known: undefined }]);
    expect(compareOrder(unknown, NONE).prices.get(1)).toBeNull();
    expect(
      answered(unknown, {
        "price:1": { choice: "OTHER", eachSatang: 100 },
      }).prices.get(1),
    ).toEqual({ eachSatang: 100 });
  });
});

describe("what they have to agree to", () => {
  it("is each price and day that is not as they wrote it", () => {
    const differs = differsOf([
      {
        no: 1,
        amount: pieces(10),
        theirSatang: 400,
        price: { eachSatang: 420 },
        deliveries: [{ no: 1, wantedOn: "2027-01-13", on: "2027-01-15" }],
      },
      {
        no: 2,
        amount: pieces(10),
        theirSatang: 400,
        price: { eachSatang: 420, discount: { kind: "EACH", value: 400 } },
        deliveries: [{ no: 2, on: "2027-01-15" }],
      },
    ]);
    expect(differs).toEqual({
      prices: [{ line: 1, theirSatang: 400, ourSatang: 420 }],
      days: [
        { line: 1, delivery: 1, theirs: "2027-01-13", ours: "2027-01-15" },
      ],
    });
    expect([...questionsBehind(differs)]).toEqual([
      "price:1",
      "day:2027-01-13",
      "days",
    ]);
  });
});

describe("a day in a change", () => {
  const [D10, D15, D20] = ["2027-01-10", "2027-01-15", "2027-01-20"];
  const changed = (
    deliveries: LineFacts["deliveries"],
    more: Partial<OrderFacts> = {},
  ) => order([{ ...line, deliveries }], { change: { firstOn: D15 }, ...more });
  const amount = pieces(1_000);

  it("is asked only when it is another one, or before the first", () => {
    expect(
      keys(changed([{ no: 1, amount, wantedOn: D15, agreedOn: D15 }])),
    ).toEqual([]);
    expect(
      keys(changed([{ no: 1, amount, wantedOn: D20, agreedOn: D15 }])),
    ).toEqual([`day:${D20} DAY`]);
    // A new delivery: earlier than what was agreed, and later.
    expect(keys(changed([{ no: 2, amount, wantedOn: D10 }]))).toEqual([
      `day:${D10} DAY`,
    ]);
    expect(keys(changed([{ no: 2, amount, wantedOn: D20 }]))).toEqual([]);
  });

  it("goes back for each delivery to the day that one had", () => {
    const facts = changed([
      { no: 1, amount, wantedOn: D20, agreedOn: D15 },
      // Only on the same day by chance: nobody asked about this one.
      { no: 2, amount, wantedOn: D20 },
    ]);
    const days = (answer: Answer) => [
      ...answered(facts, { [`day:${D20}`]: answer }).days,
    ];
    expect(days({ choice: "KEEP" })).toEqual([
      [1, D15],
      [2, D20],
    ]);
    expect(days({ choice: "TAKE" })).toEqual([
      [1, D20],
      [2, D20],
    ]);
    const earlier = changed([{ no: 2, amount, wantedOn: D10 }]);
    expect([
      ...answered(earlier, { [`day:${D10}`]: { choice: "KEEP" } }).days,
    ]).toEqual([[2, D15]]);
  });
});

describe("a yes to a day", () => {
  const [D10, D15] = ["2027-01-10", "2027-01-15"];
  const on = (...items: readonly (readonly [item: string, amount: number])[]) =>
    order(
      items.map(([item, amount], index) => ({
        ...line,
        no: index + 1,
        item: [item],
        deliveries: [{ no: index + 1, amount: pieces(amount), wantedOn: D10 }],
      })),
      { quotedOn: D15 },
    );
  /** Whether it is asked again after this answer to 100 boxes. */
  const isAsked = (choice: "TAKE" | "KEEP", now: OrderFacts) => {
    const key = `day:${D10}`;
    const { basis } = compareOrder(on(["box", 100]), NONE).questions.find(
      (one) => one.key === key,
    )!;
    return compareOrder(
      now,
      new Map([[key, { basis, answer: { choice } }]]),
    ).open.some((one) => one.key === key);
  };

  it("is for as many pieces as were asked about, and for fewer", () => {
    expect(isAsked("TAKE", on(["box", 100]))).toBe(false);
    expect(isAsked("TAKE", on(["box", 60]))).toBe(false);
    expect(isAsked("TAKE", on(["box", 60], ["box", 40]))).toBe(false);
  });

  it("is asked again for more of them, and for another item", () => {
    expect(isAsked("TAKE", on(["box", 900]))).toBe(true);
    expect(isAsked("TAKE", on(["box", 60], ["box", 41]))).toBe(true);
    expect(isAsked("TAKE", on(["tray", 100]))).toBe(true);
    expect(isAsked("TAKE", on(["box", 100], ["tray", 1]))).toBe(true);
  });

  it("is not needed for our own day", () => {
    expect(isAsked("KEEP", on(["box", 900], ["tray", 1]))).toBe(false);
  });
});

describe("what may be done while a running order is changed", () => {
  const may = (status: "CHECK" | "DEPOSIT" | "RUNNING", changing: boolean) =>
    ORDER_ACTION_NAMES.filter((action) =>
      mayDoOrder(action, { status, changing }, new Set(["CONTACT"])),
    );
  it("gives a change up, and drops only a new order", () => {
    expect(may("CHECK", true)).toEqual([
      "save",
      "ask",
      "confirm",
      "deposit",
      "giveUp",
    ]);
    expect(may("CHECK", false)).toEqual(["save", "ask", "confirm", "drop"]);
    expect(may("RUNNING", false)).toEqual([
      "deposit",
      "sendSome",
      "change",
      "closeRest",
    ]);
  });
});

describe("who", () => {
  const only = (...steps: OrderStep[]) => new Set(steps);

  it("sees money: everybody but the Planner", () => {
    expect(orderSeen(only())).toBeNull();
    expect(orderSeen(only("PLAN"))).toEqual({ money: false, profit: false });
    expect(orderSeen(only("CONTACT"))).toEqual({ money: true, profit: false });
    for (const step of ["PRICE", "APPROVE"] as const)
      expect(orderSeen(only(step))).toEqual({ money: true, profit: true });
  });

  it("answers: the role of the question, and Customer contact only keeps", () => {
    for (const kind of QUESTION_KINDS) {
      if (QUESTIONS[kind].step === "APPROVE") continue;
      const question = { kind, price: { theirSatang: 1, ourSatang: 2 } };
      const { step } = QUESTIONS[kind];
      expect(choicesFor(question, only(step)).length).toBeGreaterThan(0);
      expect(
        choicesFor(question, only("CONTACT")).filter((one) => one !== "KEEP"),
      ).toEqual([]);
      expect(choicesFor(question, only("APPROVE"))).toEqual([]);
      if (QUESTIONS[kind].money)
        expect(choicesFor(question, only("PLAN"))).toEqual([]);
    }
  });

  it("lets it go: only the Price approver; a deposit first also contact", () => {
    for (const steps of [only("PRICE"), only("PLAN"), only("PRICE", "PLAN")])
      for (const kind of ["LOW_PRICE", "CREDIT"] as const)
        expect(choicesFor({ kind }, steps)).toEqual([]);
    expect(choicesFor({ kind: "LOW_PRICE" }, only("CONTACT"))).toEqual([]);
    expect(choicesFor({ kind: "CREDIT" }, only("CONTACT"))).toEqual([
      "DEPOSIT",
    ]);
    expect(choicesFor({ kind: "LOW_PRICE" }, only("APPROVE"))).toEqual([
      "ALLOW",
      "REFUSE",
    ]);
    expect(choicesFor({ kind: "CREDIT" }, only("APPROVE"))).toEqual([
      "ALLOW",
      "DEPOSIT",
    ]);
  });

  it("hears of a low price: only who sees the profit", () => {
    const order = {
      open: [
        { step: "PRICE" as const, count: 1 },
        { step: "APPROVE" as const, count: 2 },
      ],
      asksLowPrice: true,
    };
    for (const steps of [only("PRICE"), only("APPROVE", "CONTACT")])
      expect(openSeen(order, orderSeen(steps))).toEqual(order.open);
    for (const steps of [only("CONTACT"), only("PLAN")]) {
      expect(openSeen(order, orderSeen(steps))).toEqual([
        { step: "PRICE", count: 2 },
        { step: "APPROVE", count: 1 },
      ]);
      expect(questionSeen("LOW_PRICE", orderSeen(steps))).toBe(false);
    }
    expect(questionSeen("CREDIT", orderSeen(only("CONTACT")))).toBe(true);
    expect(questionSeen("CREDIT", orderSeen(only("PLAN")))).toBe(false);
  });

  it("does the steps of the whole order: only Customer contact", () => {
    const check = { status: "CHECK" as const, agreement: undefined };
    for (const step of ORDER_STEPS.slice(1))
      expect(
        ORDER_ACTION_NAMES.filter((name) =>
          mayDoOrder(name, check, only(step)),
        ),
      ).toEqual([]);
    expect(
      ORDER_ACTION_NAMES.filter((name) =>
        mayDoOrder(name, check, only("CONTACT")),
      ),
    ).toEqual(["save", "ask", "confirm", "drop"]);
  });

  it("is waited for: more than one at the same time", () => {
    expect(orderWaitsFor([])).toEqual(["CONTACT"]);
    expect(
      orderWaitsFor([
        { kind: "PRICE_DIFFERS", state: "ASKED" },
        { kind: "DAY", state: "ASKED" },
        { kind: "MAKE", state: "ANSWERED" },
      ]),
    ).toEqual(["PRICE", "PLAN"]);
    expect(orderWaitsFor([{ kind: "DAY", state: "NEW" }])).toEqual(["CONTACT"]);
  });

  it("reads the history: the Planner no line about money, and no words", () => {
    const planner = orderSeen(only("PLAN"))!;
    for (const kind of ORDER_EVENT_KINDS)
      expect(orderEventSeen({ kind }, planner)).toEqual({
        line: !["FILE_", "DEPOSIT_", "LESS_"].some((start) =>
          kind.startsWith(start),
        ),
        words: false,
      });
    for (const question of QUESTION_KINDS)
      expect(orderEventSeen({ kind: "ANSWERED", question }, planner).line).toBe(
        !QUESTIONS[question].money,
      );
  });
});

describe("what an answer belongs to", () => {
  it.each(["PRICE_DIFFERS", "NEW_ITEM"])(
    "asks %s again for another item or amount",
    (kind) => {
      const before = {
        ...line,
        known: { ...quoted, quoted: false },
        ...(kind === "PRICE_DIFFERS" ? { theirSatang: 410 } : {}),
      };
      const [old] = compareOrder(order([before]), NONE).questions;
      expect(old?.kind).toBe(kind);
      const answers = new Map([
        [old!.key, { basis: old!.basis, answer: { choice: "KEEP" as const } }],
      ]);
      for (const edit of [{ item: ["p2", "ใบ"] }, { amount: pieces(12001) }])
        expect(
          compareOrder(order([{ ...before, ...edit }]), answers).open,
        ).toMatchObject([{ kind }]);
    },
  );
  it("asks the Planner again for new words or another unit without a product", () => {
    const before = { ...line, product: undefined };
    const [old] = compareOrder(order([before]), NONE).questions;
    const answers = new Map([
      [
        old!.key,
        {
          basis: old!.basis,
          answer: {
            choice: "OTHER" as const,
            productId: "box",
            perPallet: 100,
          },
        },
      ],
    ]);
    expect(compareOrder(order([before]), answers).open).toEqual([]);
    for (const item of [
      ["p2", "ใบ"],
      ["p1", "ชุด"],
    ])
      expect(
        compareOrder(order([{ ...before, item }]), answers).open,
      ).toMatchObject([{ kind: "MAKE" }]);
  });
});
