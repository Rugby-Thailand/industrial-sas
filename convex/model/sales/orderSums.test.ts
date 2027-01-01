import { describe, expect, it } from "vitest";

import type { Answers, Compared, Question } from "./orders";
import {
  depositOf,
  firstDeposit,
  linesUnder,
  withSums,
  type SumsFacts,
} from "./orderSums";

const compared = (open: readonly Question[] = [], priced = true): Compared => ({
  questions: open,
  open,
  prices: new Map([[1, priced ? { eachSatang: 290 } : null]]),
  made: new Map(),
  makes: new Map(),
  days: new Map(),
  discount: undefined,
});
const none: Answers = new Map();
/** Bang Na Bakery: 60,000 boxes at 2.90, and what they owe already. */
const bakery = (totalSatang = 18_618_000): SumsFacts => ({
  totalSatang,
  credit: { limitSatang: 20_000_000, owedSatang: 4_500_000, more: false },
});
const keys = (from: Compared) => from.open.map(({ key }) => key);

describe("over the credit limit", () => {
  const ask = withSums(compared(), bakery(), none).questions[0]!;
  const answered = (more: object = {}): Answers =>
    new Map([
      [
        "credit",
        {
          basis: ask.basis,
          answer: { choice: "ALLOW" as const },
          credit: ask.credit,
          ...more,
        },
      ],
    ]);

  it("asks with the sums, and not at the limit itself", () => {
    expect(ask.credit).toEqual({
      limitSatang: 20_000_000,
      owedSatang: 4_500_000,
      totalSatang: 18_618_000,
      overSatang: 3_118_000,
    });
    expect(keys(withSums(compared(), bakery(15_500_000), none))).toEqual([]);
    expect(keys(withSums(compared(), bakery(15_500_001), none))).toEqual([
      "credit",
    ]);
    const { credit: _, ...without } = bakery();
    expect(keys(withSums(compared(), without, none))).toEqual([]);
  });

  it("stands for as much as it was given for, and no more", () => {
    for (const [total, open] of [
      [18_618_000, []],
      [16_000_000, []],
      [18_618_001, ["credit"]],
    ] as const)
      expect(keys(withSums(compared(), bakery(total), answered()))).toEqual(
        open,
      );
  });

  const owing = (owedSatang: number, totalSatang?: number): SumsFacts => ({
    ...bakery(totalSatang),
    credit: { ...bakery().credit!, owedSatang },
  });
  it("is asked again when they owe more, also for a smaller order", () => {
    for (const [facts, open] of [
      [owing(4_500_001), ["credit"]],
      [owing(5_000_000, 18_118_001), ["credit"]],
      // Not more over the limit than was allowed.
      [owing(5_000_000, 18_118_000), []],
      [owing(4_000_000), []],
      // Less is owed, but the order itself is bigger.
      [owing(4_000_000, 18_618_001), ["credit"]],
    ] as const)
      expect(keys(withSums(compared(), facts, answered()))).toEqual(open);
  });

  it("does not take a new answer to sums that changed meanwhile", () => {
    const facts = owing(4_000_000);
    expect(keys(withSums(compared(), facts, answered()))).toEqual([]);
    expect(
      keys(withSums(compared(), facts, answered({ isNew: true }))),
    ).toEqual(["credit"]);
  });

  it("waits for every price, and keeps what was answered", () => {
    const waits = compared([], false);
    expect(withSums(waits, bakery(0), none).questions).toEqual([]);
    const kept = withSums(waits, bakery(0), answered());
    expect(kept.questions).toEqual([ask]);
    expect(kept.open).toEqual([]);
  });

  it("is asked when nobody can add up all they owe", () => {
    const credit = { limitSatang: 1e12, owedSatang: 1, more: true };
    expect(
      keys(withSums(compared(), { totalSatang: 1, credit }, none)),
    ).toEqual(["credit"]);
  });

  it("says how much deposit was answered", () => {
    const deposit = answered({
      answer: { choice: "DEPOSIT", depositBps: 3_000 },
    });
    expect(withSums(compared(), bakery(), deposit).depositBps).toBe(3_000);
    expect(withSums(compared(), bakery(), answered()).depositBps).toBe(
      undefined,
    );
    expect(firstDeposit(undefined)).toBe(3_000);
    expect(firstDeposit(1_000)).toBe(3_000);
    expect(firstDeposit(5_000)).toBe(5_000);
  });
});

describe("a low price", () => {
  const low = { totalSatang: 1, low: { priceKey: "p1" } };

  it("is asked once nobody changes a price any more", () => {
    const price: Question = { key: "price:1", kind: "PRICE_NEEDED", basis: "" };
    const day: Question = { key: "day:1", kind: "DAY", basis: "" };
    expect(keys(withSums(compared([price]), low, none))).toEqual(["price:1"]);
    expect(keys(withSums(compared([day]), low, none))).toEqual([
      "day:1",
      "lowPrice",
    ]);
  });

  it("is allowed for exactly this", () => {
    const yes = (basis: string): Answers =>
      new Map([["lowPrice", { basis, answer: { choice: "ALLOW" } }]]);
    expect(keys(withSums(compared(), low, yes("p1")))).toEqual([]);
    expect(keys(withSums(compared(), low, yes("p2")))).toEqual(["lowPrice"]);
  });

  it("comes from the items under the limit with the whole discount", () => {
    const sums = (nets: number[], netSatang: number) => ({
      lines: nets.map((net) => ({ netSatang: net }) as never),
      subtotalSatang: nets.reduce((sum, net) => sum + net, 0),
      netSatang,
    });
    // 12%: 88 of 100 is the limit itself.
    expect(linesUnder(sums([100, 100], 200), [89, 88], 1_200)).toEqual([0]);
    expect(linesUnder(sums([100, 100], 180), [89, 88], 1_200)).toEqual([0, 1]);
    // Less 2% for paying early, 88 is under it too.
    expect(linesUnder(sums([100, 100], 200), [89, 88], 1_200, 200)).toEqual([
      0, 1,
    ]);
    // Without a cost it is neither.
    expect(linesUnder(sums([100, 100], 200), [null, 95], 1_200)).toEqual([1]);
  });
});

it("needs a yes for less than the deposit", () => {
  const of = (cameSatang: number, overCredit = false) => {
    const { complete, needsYes } = depositOf({
      dueSatang: 5_585_400,
      cameSatang,
      overCredit,
    });
    return [complete, needsYes];
  };
  expect(of(5_585_400)).toEqual([true, false]);
  expect(of(5_585_399)).toEqual([false, true]);
  // Agreed in the terms only, and nothing came: `startAnyway` alone.
  expect(of(0)).toEqual([false, false]);
  expect(of(0, true)).toEqual([false, true]);
});
