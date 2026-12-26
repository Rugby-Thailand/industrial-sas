import { describe, expect, it } from "vitest";

import { amountText, baht, satangOf } from "../parts/money";
import { addMonths, shortMonth } from "../parts/months";
import { deductionsOf, emptyMoney, firstMonths, hasMoneyWork } from "./money";

describe("amounts", () => {
  it.each([
    ["1", 100],
    ["1,234.5", 123_450],
    ["0.07", 7],
    [" 20 ", 2_000],
  ])("reads %s", (text, satang) => {
    expect(satangOf(text)).toBe(satang);
  });

  it.each(["", "0", "0.00", ".", "1.234", "1.2.3", "-5", "abc", "๕๐"])(
    "does not guess at %s",
    (text) => {
      expect(satangOf(text)).toBeNull();
    },
  );

  it("writes what it can read again", () => {
    for (const satang of [1, 10, 100, 123_450, 1_000_000])
      expect(satangOf(amountText(satang))).toBe(satang);
    expect(baht(123_450)).toBe("฿1,234.50");
    expect(baht(500_000)).toBe("฿5,000");
  });
});

describe("months", () => {
  it("crosses the end of a year both ways", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(firstMonths("2026-12-26", 1)).toEqual(["2026-12", "2027-01"]);
    expect(firstMonths("2026-12-26", -3)).toEqual(["2026-12"]);
  });

  it("names a month in a few letters", () => {
    expect(shortMonth("2027-01", "en")).toBe("Jan");
    expect(shortMonth("2027-01", "th")).toBe("ม.ค.");
  });
});

it("splits an advance without losing a satang", () => {
  const draft = {
    ...emptyMoney("2026-12-26", [], null),
    amount: "1000",
    installments: 3,
  };
  const parts = deductionsOf(draft);
  expect(parts).toEqual([33_334, 33_333, 33_333]);
  expect(parts.reduce((sum, part) => sum + part, 0)).toBe(100_000);
});

it("counts only typed money as work to keep", () => {
  const empty = emptyMoney("2026-12-26", [], null);
  expect(hasMoneyWork(empty)).toBe(false);
  expect(hasMoneyWork({ ...empty, payMonth: null })).toBe(false);
  expect(hasMoneyWork({ ...empty, amount: "5" })).toBe(true);
  expect(hasMoneyWork({ ...empty, reason: " x" })).toBe(true);
});
