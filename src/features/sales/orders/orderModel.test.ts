/** Pure order screen calculations: amounts, profit, low price, and closing. */
import { describe, expect, it } from "vitest";
import { approverOrder } from "@tests/fixtures/order";

import type { RestLine } from "./orderApi";
import {
  amountText,
  canCloseRest,
  closeRestPlan,
  defaultSendWay,
  lineProfit,
  lowPriceBreakdown,
  piecesText,
  poText,
  restOff,
  undatedAmount,
} from "./orderModel";

describe("amounts and send way", () => {
  it("formats pieces and thousandths amounts", () => {
    expect(piecesText(12_000)).toBe("12,000");
    expect(amountText(4_000_000)).toBe("4,000");
    expect(amountText(2_500)).toBe("2.5");
  });

  it("writes PO before their number, unless they did", () => {
    expect(["4410", "PO-4410", "p.o. 4410"].map(poText)).toEqual([
      "PO 4410",
      "PO-4410",
      "p.o. 4410",
    ]);
  });

  it("sums undated deliveries with later pieces", () => {
    expect(
      undatedAmount(
        [
          { quantity: { units: 3000, scale: 0 } },
          { quantity: { units: 1000, scale: 0 } },
        ],
        { units: 500, scale: 0 },
      ),
    ).toBe(4_500_000);
    expect(undatedAmount([], undefined)).toBe(0);
  });

  it("defaults the send way to LINE or EMAIL when it came in that way", () => {
    expect(defaultSendWay("LINE")).toBe("LINE");
    expect(defaultSendWay("EMAIL")).toBe("EMAIL");
    expect(defaultSendWay("PHONE")).toBe("PRINT");
    expect(defaultSendWay(undefined)).toBe("PRINT");
  });
});

describe("profit and low-price breakdown", () => {
  it("computes single-line profit and flags margins under the limit", () => {
    const qty = { units: 10_000, scale: 0 };
    const cost = { eachE4: 35_000, extras: [] };
    expect(lineProfit(qty, 400, cost, 1200)).toEqual({
      profitSatang: 500_000,
      bps: 1250,
      bad: false,
    });
    expect(lineProfit(qty, 380, cost, 1200)).toEqual({
      profitSatang: 300_000,
      bps: 789,
      bad: true,
    });
    expect(lineProfit(qty, 400, undefined, 1200)).toBeNull();
    expect(lineProfit(qty, 0, cost, 1200)).toBeNull();
  });

  it("compares line profit against the limit before rounding", () => {
    const qty = { units: 1000, scale: 0 };
    // 11,996 / 100,000 = 11.996%, which rounds to 12.00% (1200 bps) but is under 12%.
    const justUnder = {
      eachE4: 8800,
      extras: [{ name: "die", amountE4: 400, per: "ONCE" as const }],
    };
    expect(lineProfit(qty, 100, justUnder, 1200)).toEqual({
      profitSatang: 11_996,
      bps: 1200,
      bad: true,
    });
    // Exact 12.00% is allowed.
    expect(lineProfit(qty, 100, { eachE4: 8800, extras: [] }, 1200)).toEqual({
      profitSatang: 12_000,
      bps: 1200,
      bad: false,
    });
  });

  it("finds low-margin rows and detects early-payment discount tipping", () => {
    const low = lowPriceBreakdown({
      ...approverOrder,
      profit: { ...approverOrder.profit!, marginBps: 800, under: true },
      costs: [{ line: 1, eachE4: 39_000, extras: [] }],
    });
    expect(low.byEarly).toBe(false);
    expect(low.rows).toHaveLength(1);
    expect(low.rows[0]!.bps).toBe(714);

    const early = lowPriceBreakdown({
      ...approverOrder,
      offer: {
        ...approverOrder.offer!,
        terms: { ...approverOrder.offer!.terms, earlyBps: 500 },
      },
      profit: { ...approverOrder.profit!, marginBps: 1300, under: true },
      costs: [{ line: 1, eachE4: 36_000, extras: [] }],
    });
    expect(early.byEarly).toBe(true);
    expect(early.looksEnough(early.rows[0]!.bps)).toBe(true);
  });
});

describe("closing the rest", () => {
  const row = (over: Partial<RestLine> = {}): RestLine => ({
    line: 1,
    text: "Mailer box",
    unit: "pcs",
    ordered: 12_000,
    sent: 2000,
    here: 3000,
    toMake: 7000,
    noJob: false,
    ...over,
  });

  it("counts pieces coming off under KEEP vs FREE", () => {
    expect(canCloseRest(row())).toBe(true);
    expect(canCloseRest(row({ noJob: true }))).toBe(false);
    expect(canCloseRest(row({ here: 0, toMake: 0 }))).toBe(false);
    expect(restOff(row(), "KEEP")).toBe(7000);
    expect(restOff(row(), "FREE")).toBe(10_000);
  });

  it("builds the payload and tells when nothing of the order stays", () => {
    const kept = closeRestPlan([row()], new Set(), {});
    expect(kept.closes).toBe(true);
    expect(kept.ends).toBe(false);
    expect(kept.lines).toEqual([{ line: 1, here: 3000, made: "KEEP" }]);

    const empty = closeRestPlan([row({ sent: 0 })], new Set(), {
      1: { what: "FREE", here: 500 },
    });
    expect(empty.closes).toBe(true);
    expect(empty.ends).toBe(true);

    const skipped = closeRestPlan([row()], new Set([1]), {});
    expect(skipped.closes).toBe(false);

    const noJob = closeRestPlan(
      [row({ noJob: true, sent: 0, here: 0, toMake: 0 })],
      new Set(),
      {},
    );
    expect(noJob.allNoJob).toBe(true);
    expect(noJob.closes).toBe(true);
    expect(noJob.ends).toBe(true);
  });

  it("names every item when nothing is left out", () => {
    const rows = [
      row({ here: 0 }),
      row({ line: 2, here: 0 }),
      row({ line: 3, sent: 12_000, here: 0, toMake: 0 }),
      row({ line: 4, sent: 0, here: 0, toMake: 0, noJob: true }),
    ];
    const lineNos = (left: readonly number[]) =>
      closeRestPlan(rows, new Set(left), {}).lines.map(({ line }) => line);
    expect(lineNos([])).toEqual([1, 2, 3, 4]);
    expect(lineNos([2])).toEqual([1]);
    expect(closeRestPlan(rows.slice(2), new Set(), {}).closes).toBe(false);
  });
});
