import { describe, expect, it } from "vitest";

import {
  ACTIONS,
  EVENT_KINDS,
  eventSeen,
  isOpen,
  mayDo,
  NEXT,
  QUOTATION_ACTIONS,
  QUOTATION_STATUSES,
  STEPS,
  whatIsSeen,
  type Step,
} from "./quotations";

const has = (...steps: Step[]) => new Set(steps);

describe("the steps of a quotation", () => {
  it("leaves no open quotation without something its person can do", () => {
    for (const status of QUOTATION_STATUSES) {
      const who = NEXT[status];
      // The order takes over from ACCEPTED; its part is not here yet.
      if (who === "NOBODY" || who === "CUSTOMER" || status === "ACCEPTED")
        continue;
      const can = QUOTATION_ACTIONS.filter((action) =>
        mayDo(action, status, has(who)),
      );
      expect(can, status).not.toEqual([]);
    }
    expect(QUOTATION_STATUSES.filter((status) => !isOpen(status))).toEqual([
      "ORDERED",
      "LOST",
      "DROPPED",
    ]);
  });

  it("gives each action to one step, and to nobody without it", () => {
    for (const action of QUOTATION_ACTIONS)
      for (const status of ACTIONS[action].from) {
        expect(mayDo(action, status, has(ACTIONS[action].step))).toBe(true);
        const others = STEPS.filter((step) => step !== ACTIONS[action].step);
        expect(mayDo(action, status, has(...others))).toBe(false);
      }
  });

  it("lets one person with both steps correct a cost while pricing", () => {
    expect(mayDo("saveCost", "PRICING", has("COST"))).toBe(false);
    expect(mayDo("saveCost", "PRICING", has("COST", "PRICE"))).toBe(true);
  });
});

describe("what each person sees", () => {
  const ready = { costAsked: true, priceFinished: true };
  const working = { costAsked: true, priceFinished: false };

  it.each([
    ["CONTACT", working, { price: false, cost: false, profit: false }],
    ["CONTACT", ready, { price: true, cost: false, profit: false }],
    ["COST", ready, { price: false, cost: true, profit: false }],
    ["PRICE", working, { price: true, cost: true, profit: true }],
    ["APPROVE", working, { price: true, cost: true, profit: true }],
  ] as const)("gives %s its own parts", (step, quotation, sees) => {
    expect(whatIsSeen(has(step), quotation)).toEqual(sees);
  });

  it("opens nothing without a right, or before a cost was asked", () => {
    expect(whatIsSeen(has(), ready)).toBeNull();
    expect(
      whatIsSeen(has("COST"), { costAsked: false, priceFinished: true }),
    ).toBeNull();
  });

  it("keeps words about money from who may not read them", () => {
    const reads = (step: Step) => {
      const sees = whatIsSeen(has(step), ready)!;
      return EVENT_KINDS.filter((kind) => {
        const seen = eventSeen(kind, has(step), sees);
        return !seen.line || !seen.words;
      });
    };
    expect(reads("CONTACT")).toEqual(["COST_MAKER_ASKED", "LOW_PRICE_ALLOWED"]);
    expect(reads("COST")).toEqual([
      "LOW_PRICE_ALLOWED",
      "ANSWERED_YES",
      "ANSWERED_NO",
      "ANSWERED_CHANGE",
    ]);
    expect(reads("PRICE")).toEqual([]);
    expect(reads("APPROVE")).toEqual([]);
  });
});
