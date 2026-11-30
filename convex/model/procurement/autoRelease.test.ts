import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  EMPTY_LEDGER,
  decisionOutcome,
  effectiveMode,
  fitsDailyLimit,
  isRefused,
  itemKey,
  modeTransition,
  releaseDay,
  repeatBasis,
  reservationAfter,
  reserve,
  ruleNumbers,
  unreserve,
  withinVariance,
  type BasisOrder,
  type DailyLedger,
  type PricedLine,
  type ReleaseMode,
  type ReservationState,
} from "./autoRelease";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 3);
const gloves = itemKey({
  categoryKey: "ppe",
  description: "Nitrile gloves",
  unit: "box",
  quantityScale: 0,
});
const line = (overrides: Partial<PricedLine> = {}): PricedLine => ({
  lineKey: "L1",
  itemKey: gloves,
  unitPriceMinor: 1000,
  discountBasisPoints: 0,
  ...overrides,
});
const order = (overrides: Partial<BasisOrder> = {}): BasisOrder => ({
  orderId: "po-1",
  number: "PO-0001",
  revision: 1,
  currency: "THB",
  issuedAt: NOW - 5 * DAY,
  lines: [line()],
  ...overrides,
});
const terms = {
  currency: "THB",
  now: NOW,
  windowDays: 30,
  varianceBasisPoints: 500,
};

describe("modes", () => {
  it("runs a scope at the lower of the organization and supplier rules", () => {
    expect(effectiveMode("ENABLED", "ENABLED")).toBe("ENABLED");
    expect(effectiveMode("ENABLED", "DRY_RUN")).toBe("DRY_RUN");
    expect(effectiveMode("DRY_RUN", "ENABLED")).toBe("DRY_RUN");
    expect(effectiveMode("ENABLED", undefined)).toBe("OFF");
    expect(effectiveMode(undefined, "ENABLED")).toBe("OFF");
  });

  it("enables sending only after a dry run, and only for the policy owner or an administrator", () => {
    expect(modeTransition(undefined, "DRY_RUN", false)).toBeNull();
    expect(modeTransition("OFF", "ENABLED", true)).toEqual({
      refused: "DRY_RUN_REQUIRED",
    });
    expect(modeTransition(undefined, "ENABLED", true)).toEqual({
      refused: "DRY_RUN_REQUIRED",
    });
    expect(modeTransition("DRY_RUN", "ENABLED", false)).toEqual({
      refused: "ENABLE_NOT_ALLOWED",
    });
    expect(modeTransition("DRY_RUN", "ENABLED", true)).toBeNull();
    expect(modeTransition("ENABLED", "ENABLED", true)).toBeNull();
    // Anyone who manages release can turn sending down.
    expect(modeTransition("ENABLED", "DRY_RUN", false)).toBeNull();
    expect(modeTransition("ENABLED", "OFF", false)).toBeNull();
  });

  it("never reaches ENABLED from any history without a dry run immediately before it", () => {
    const mode = fc.constantFrom<ReleaseMode>("OFF", "DRY_RUN", "ENABLED");
    fc.assert(
      fc.property(
        fc.array(fc.tuple(mode, fc.boolean()), { maxLength: 30 }),
        (steps) => {
          let current: ReleaseMode | undefined;
          for (const [next, canEnable] of steps) {
            const refused = modeTransition(current, next, canEnable);
            if (refused !== null) continue;
            if (next === "ENABLED") {
              expect(canEnable).toBe(true);
              expect(["DRY_RUN", "ENABLED"]).toContain(current);
            }
            current = next;
          }
        },
      ),
    );
  });

  it("decides queued, would-release or held from the mode and the reasons", () => {
    expect(decisionOutcome("ENABLED", [])).toBe("QUEUED");
    expect(decisionOutcome("DRY_RUN", [])).toBe("WOULD_RELEASE");
    expect(decisionOutcome("ENABLED", ["ORDER_LIMIT"])).toBe("HELD");
    expect(decisionOutcome("DRY_RUN", ["DAILY_LIMIT"])).toBe("HELD");
  });
});

describe("repeat-order eligibility", () => {
  it("holds when the search budget cannot prove the latest basis", () => {
    expect(
      repeatBasis([line()], [order()], {
        ...terms,
        unscannedIssuedThrough: NOW - 4 * DAY,
      }),
    ).toMatchObject({ reasons: ["BASIS_SEARCH_LIMIT"], basis: [] });
    expect(
      repeatBasis([line()], [order()], {
        ...terms,
        unscannedIssuedThrough: NOW - 6 * DAY,
      }).reasons,
    ).toEqual([]);
  });

  it("keeps separated categories and field boundaries distinct", () => {
    const key = (
      categoryKey: string | string[],
      description = "gloves",
      unit = "box",
    ) => itemKey({ categoryKey, description, unit, quantityScale: 0 });
    expect(key(["ppe", "supplies"])).not.toBe(key("ppe,supplies"));
    expect(key("a", "b|c")).not.toBe(key("a|b", "c"));
  });

  it("matches every line to a recent fully received order of the same item", () => {
    expect(repeatBasis([line()], [order()], terms)).toEqual({
      reasons: [],
      basis: [
        { lineKey: "L1", orderId: "po-1", orderNumber: "PO-0001", revision: 1 },
      ],
    });
  });

  it("holds a new item, another currency, or a basis outside the window", () => {
    const other = itemKey({
      categoryKey: "ppe",
      description: "Safety boots",
      unit: "pair",
      quantityScale: 0,
    });
    expect(repeatBasis([line({ itemKey: other })], [order()], terms)).toEqual({
      reasons: ["NO_REPEAT_BASIS"],
      basis: [],
    });
    expect(
      repeatBasis([line()], [order({ currency: "USD" })], terms).reasons,
    ).toEqual(["NO_REPEAT_BASIS"]);
    expect(
      repeatBasis([line()], [order({ issuedAt: NOW - 31 * DAY })], terms)
        .reasons,
    ).toEqual(["NO_REPEAT_BASIS"]);
    expect(repeatBasis([], [order()], terms).reasons).toEqual([
      "NO_REPEAT_BASIS",
    ]);
  });

  it("compares the net price with the most recently issued basis", () => {
    const older = order({
      orderId: "po-0",
      number: "PO-0000",
      issuedAt: NOW - 20 * DAY,
      lines: [line({ unitPriceMinor: 2000 })],
    });
    const result = repeatBasis(
      [line({ unitPriceMinor: 1050 })],
      [older, order()],
      terms,
    );
    expect(result.reasons).toEqual([]);
    expect(result.basis[0]?.orderNumber).toBe("PO-0001");
    expect(
      repeatBasis([line({ unitPriceMinor: 1051 })], [order()], terms).reasons,
    ).toEqual(["PRICE_VARIANCE"]);
    // A 10% discount brings 1150 to a net 1035, within 5% of 1000.
    expect(
      repeatBasis(
        [line({ unitPriceMinor: 1150, discountBasisPoints: 1000 })],
        [order()],
        terms,
      ).reasons,
    ).toEqual([]);
  });

  it("treats item keys by category, normalized description, unit and precision", () => {
    expect(
      itemKey({
        categoryKey: "ppe",
        description: "  NITRILE   gloves ",
        unit: "Box",
        quantityScale: 0,
      }),
    ).toBe(gloves);
    expect(
      itemKey({
        categoryKey: "ppe",
        description: "Nitrile gloves",
        unit: "box",
        quantityScale: 1,
      }),
    ).not.toBe(gloves);
    expect(
      itemKey({
        categoryKey: "cleaning",
        description: "Nitrile gloves",
        unit: "box",
        quantityScale: 0,
      }),
    ).not.toBe(gloves);
  });

  it("accepts exactly the prices within the variance, symmetrically", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 5000 }),
        (basis, price, variance) => {
          const expected =
            BigInt(Math.abs(price - basis)) * 10_000n <=
            BigInt(variance) * BigInt(basis);
          expect(
            withinVariance(
              line({ unitPriceMinor: price }),
              line({ unitPriceMinor: basis }),
              variance,
            ),
          ).toBe(expected);
        },
      ),
    );
  });
});

describe("daily limit", () => {
  it("reserves up to the limit and refuses the order that would exceed it", () => {
    const first = reserve(EMPTY_LEDGER, 600, 1000);
    expect(first).toEqual({ reservedMinor: 600, simulatedMinor: 0 });
    expect(reserve(first as DailyLedger, 500, 1000)).toEqual({
      refused: "DAILY_LIMIT",
    });
    expect(reserve(first as DailyLedger, 400, 1000)).toEqual({
      reservedMinor: 1000,
      simulatedMinor: 0,
    });
    expect(isRefused(reserve(EMPTY_LEDGER, -1, 1000))).toBe(true);
    expect(isRefused(reserve(EMPTY_LEDGER, 1.5, 1000))).toBe(true);
  });

  it("counts dry-run simulations only for dry runs", () => {
    const ledger = { reservedMinor: 300, simulatedMinor: 600 };
    expect(fitsDailyLimit(ledger, 300, 1000, "ENABLED")).toBe(true);
    expect(fitsDailyLimit(ledger, 300, 1000, "DRY_RUN")).toBe(false);
  });

  it("never lets reservations made in any order exceed the limit", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.array(fc.integer({ min: 0, max: 400_000 }), { maxLength: 40 }),
        (limit, orders) => {
          // Concurrent queuing serializes on the day's ledger row.
          let ledger: DailyLedger = EMPTY_LEDGER;
          let queued = 0;
          for (const amount of orders) {
            const next = reserve(ledger, amount, limit);
            if (isRefused(next)) {
              expect(ledger.reservedMinor + amount).toBeGreaterThan(limit);
              continue;
            }
            ledger = next;
            queued += amount;
          }
          expect(ledger.reservedMinor).toBe(queued);
          expect(ledger.reservedMinor).toBeLessThanOrEqual(limit);
        },
      ),
    );
  });

  it("keeps a reservation while the outcome is unknown and settles it once", () => {
    const after = (
      state: string,
      extra: { uncertain?: boolean; conflict?: string },
      current: ReservationState = "HELD",
    ) =>
      reservationAfter(current, {
        state,
        uncertain: extra.uncertain ?? false,
        ...extra,
      });
    expect(after("QUEUED", {})).toBe("HELD");
    expect(after("SENDING", {})).toBe("HELD");
    expect(after("UNKNOWN", { uncertain: true })).toBe("HELD");
    expect(after("ACCEPTED", {})).toBe("KEPT");
    expect(after("FAILED", {})).toBe("RELEASED");
    expect(after("CANCELED", {})).toBe("RELEASED");
    expect(after("CANCELED", { uncertain: true })).toBe("HELD");
    expect(
      after("CANCELED", {
        uncertain: false,
        conflict: "ACCEPTED_AFTER_CANCEL",
      }),
    ).toBe("KEPT");
    // Final once settled: a retry after a failure is a buyer release.
    expect(after("QUEUED", {}, "RELEASED")).toBe("RELEASED");
    expect(after("FAILED", {}, "KEPT")).toBe("KEPT");
  });

  it("returns released amounts to the day without going below zero", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 1, max: 100_000 }),
            fc.constantFrom("ACCEPTED", "FAILED", "UNKNOWN", "CANCELED"),
            fc.boolean(),
          ),
          { maxLength: 30 },
        ),
        (sends) => {
          let ledger: DailyLedger = EMPTY_LEDGER;
          let held = 0;
          for (const [amount, state, uncertain] of sends) {
            const next = reserve(ledger, amount, 1_000_000);
            if (isRefused(next)) continue;
            ledger = next;
            const settled = reservationAfter("HELD", { state, uncertain });
            if (settled === "RELEASED") ledger = unreserve(ledger, amount);
            else held += amount;
          }
          // Unknown outcomes and acceptances stay counted.
          expect(ledger.reservedMinor).toBe(held);
        },
      ),
    );
  });
});

describe("rule numbers and the local day", () => {
  it("counts the day in the organization's zone", () => {
    // 23:30 UTC on the 29th is already the 30th in Bangkok (UTC+7).
    expect(releaseDay(Date.UTC(2026, 10, 29, 23, 30), "Asia/Bangkok")).toEqual({
      ok: true,
      value: "2026-11-30",
    });
    expect(releaseDay(Date.UTC(2026, 10, 29, 16, 59), "Asia/Bangkok")).toEqual({
      ok: true,
      value: "2026-11-29",
    });
    expect(releaseDay(NOW, "Europe/London")).toEqual({
      ok: false,
      error: { code: "TIMEZONE_UNSUPPORTED" },
    });
  });

  it("refuses unusable limits, windows and variances", () => {
    expect(ruleNumbers({ perOrderLimitMinor: 0 })).toMatchObject({
      ok: false,
      error: { field: "perOrderLimitMinor" },
    });
    expect(
      ruleNumbers({ perOrderLimitMinor: 1000, dailyLimitMinor: 999 }),
    ).toMatchObject({ ok: false, error: { field: "dailyLimitMinor" } });
    expect(
      ruleNumbers({ perOrderLimitMinor: 1000, windowDays: 0 }),
    ).toMatchObject({ ok: false, error: { field: "windowDays" } });
    expect(
      ruleNumbers({ perOrderLimitMinor: 1000, varianceBasisPoints: 5001 }),
    ).toMatchObject({
      ok: false,
      error: { field: "priceVarianceBasisPoints" },
    });
    expect(
      ruleNumbers({
        perOrderLimitMinor: 1000,
        dailyLimitMinor: 5000,
        windowDays: 90,
        varianceBasisPoints: 500,
      }),
    ).toEqual({ ok: true, value: null });
  });
});
