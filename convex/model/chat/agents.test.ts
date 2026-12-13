import { describe, expect, it } from "vitest";

import {
  budgetState,
  isModelId,
  resetDate,
  satangOf,
  spendMonth,
  validBudget,
} from "./agents";

describe("Staff LINE agent budgets", () => {
  it("warns at 80% and stops at 100% of the monthly budget", () => {
    const budget = 800;
    const at = (percent: number) => budgetState(budget * percent, budget);
    expect(at(79)).toBe("ok");
    expect(budgetState(63_999, budget)).toBe("ok");
    expect(at(80)).toBe("warning");
    expect(at(99)).toBe("warning");
    expect(at(100)).toBe("reached");
    expect(at(120)).toBe("reached");
    expect(budgetState(0, 0)).toBe("reached");
  });

  it("keeps spend per Bangkok month and resets on the first", () => {
    // 2026-11-30 17:30 UTC is already 1 December in Bangkok.
    const lateNovemberUtc = Date.UTC(2026, 10, 30, 17, 30);
    expect(spendMonth(lateNovemberUtc)).toBe("2026-12");
    expect(resetDate(lateNovemberUtc)).toBe("2027-01-01");
    expect(spendMonth(Date.UTC(2026, 10, 30, 16, 59))).toBe("2026-11");
    expect(resetDate(Date.UTC(2026, 10, 30, 16, 59))).toBe("2026-12-01");
  });

  it("converts provider cost to satang, rounding up", () => {
    // $0.01 at 36 THB/USD is 36 satang.
    expect(satangOf(10_000_000, 36)).toBe(36);
    expect(satangOf(1, 36)).toBe(1);
    expect(satangOf(0, 36)).toBe(0);
    expect(satangOf(-5, 36)).toBe(0);
  });

  it("checks models and budgets before saving", () => {
    expect(isModelId("openai/gpt-6-mini")).toBe(true);
    expect(isModelId("gpt-6-mini")).toBe(true);
    for (const bad of ["", " gpt", "gpt 6", "a".repeat(121), "../x"])
      expect(isModelId(bad)).toBe(false);
    expect(validBudget(0)).toBe(true);
    expect(validBudget(1_000_000)).toBe(true);
    for (const bad of [-1, 1.5, 1_000_001, Number.NaN])
      expect(validBudget(bad)).toBe(false);
  });
});
