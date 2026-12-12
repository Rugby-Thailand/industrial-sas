import { describe, expect, it } from "vitest";
import {
  canStepForward,
  cycleEnd,
  isDashboardDate,
  periodBounds,
  periodContaining,
  resolvePeriod,
  stepPeriod,
  type DashboardPeriod,
} from "./period";
import {
  DEFAULT_DASHBOARD_SETTINGS,
  dashboardSettingProblem,
  sameDashboardSettings,
} from "./settings";

const cycle = (year: number, month: number): DashboardPeriod => ({
  mode: "cycle",
  year,
  month,
});
const month = (year: number, value: number): DashboardPeriod => ({
  mode: "month",
  year,
  month: value,
});
const resolved = (period: DashboardPeriod, cutoff: number, today: string) => {
  const result = resolvePeriod(period, cutoff, today);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("cut-off cycles", () => {
  it("runs from the day after last month's cut-off through this month's, inclusive", () => {
    expect(periodBounds(cycle(2026, 12), 25)).toEqual({
      from: "2026-11-26",
      to: "2026-12-25",
    });
  });

  it("ends a cycle on the month's last day when the month lacks the cut-off day", () => {
    expect(cycleEnd(2026, 2, 31)).toBe("2026-02-28");
    expect(cycleEnd(2028, 2, 30)).toBe("2028-02-29");
    expect(cycleEnd(2026, 4, 31)).toBe("2026-04-30");
    // March's cycle starts the day after February's short end.
    expect(periodBounds(cycle(2026, 3), 30)).toEqual({
      from: "2026-03-01",
      to: "2026-03-30",
    });
    expect(periodBounds(cycle(2026, 2), 30)).toEqual({
      from: "2026-01-31",
      to: "2026-02-28",
    });
    // Cut-off 31 is always the calendar month.
    expect(periodBounds(cycle(2026, 2), 31)).toEqual(
      periodBounds(month(2026, 2), 25),
    );
  });

  it("crosses the year boundary in both directions", () => {
    expect(periodBounds(cycle(2027, 1), 25)).toEqual({
      from: "2026-12-26",
      to: "2027-01-25",
    });
    expect(stepPeriod(cycle(2027, 1), -1)).toEqual(cycle(2026, 12));
    expect(stepPeriod(cycle(2026, 12), 1)).toEqual(cycle(2027, 1));
    expect(stepPeriod(month(2026, 12), 1)).toEqual(month(2027, 1));
  });

  it("finds the cycle that holds today, including the day after the cut-off", () => {
    expect(periodContaining("cycle", "2026-12-25", 25)).toEqual(
      cycle(2026, 12),
    );
    expect(periodContaining("cycle", "2026-12-26", 25)).toEqual(cycle(2027, 1));
    expect(periodContaining("cycle", "2026-02-28", 30)).toEqual(cycle(2026, 2));
    expect(periodContaining("cycle", "2026-03-01", 30)).toEqual(cycle(2026, 3));
    expect(periodContaining("month", "2026-12-31", 25)).toEqual(
      month(2026, 12),
    );
  });
});

describe("resolving a period against today", () => {
  it("ends an ongoing month today and compares with the same days of the month before", () => {
    expect(resolved(month(2026, 12), 25, "2026-12-10")).toEqual({
      from: "2026-12-01",
      to: "2026-12-10",
      ongoing: true,
      days: 10,
      prev: { from: "2026-11-01", to: "2026-11-10" },
    });
  });

  it("keeps a finished period whole, with the whole period before it", () => {
    expect(resolved(month(2026, 3), 25, "2026-12-10")).toEqual({
      from: "2026-03-01",
      to: "2026-03-31",
      ongoing: false,
      days: 31,
      prev: { from: "2026-02-01", to: "2026-02-28" },
    });
    // A longer previous period is cut to this one's length.
    expect(resolved(month(2026, 2), 25, "2026-12-10").prev).toEqual({
      from: "2026-01-01",
      to: "2026-01-28",
    });
    expect(resolved(cycle(2026, 3), 31, "2026-12-10")).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-31",
      prev: { from: "2026-02-01", to: "2026-02-28" },
    });
  });

  it("resolves the cycle that ends on today's date as ongoing through today", () => {
    expect(resolved(cycle(2026, 12), 25, "2026-12-25")).toMatchObject({
      to: "2026-12-25",
      ongoing: true,
      days: 30,
      prev: { from: "2026-10-26", to: "2026-11-24" },
    });
  });

  it("moves a custom range by its length and compares with the range before", () => {
    const custom: DashboardPeriod = {
      mode: "custom",
      from: "2026-12-30",
      to: "2027-01-05",
    };
    expect(stepPeriod(custom, -1)).toEqual({
      mode: "custom",
      from: "2026-12-23",
      to: "2026-12-29",
    });
    expect(resolved(custom, 25, "2027-02-01")).toMatchObject({
      days: 7,
      prev: { from: "2026-12-23", to: "2026-12-29" },
    });
  });

  it("refuses invalid, future and over-long periods", () => {
    expect(resolvePeriod(month(2026, 13), 25, "2026-12-10")).toEqual({
      ok: false,
      error: "PERIOD_INVALID",
    });
    expect(resolvePeriod(cycle(2026, 12), 0, "2026-12-10")).toMatchObject({
      error: "PERIOD_INVALID",
    });
    expect(
      resolvePeriod(
        { mode: "custom", from: "2026-12-10", to: "2026-12-01" },
        25,
        "2026-12-10",
      ),
    ).toMatchObject({ error: "PERIOD_INVALID" });
    expect(
      resolvePeriod(
        { mode: "custom", from: "2026-02-30", to: "2026-03-01" },
        25,
        "2026-12-10",
      ),
    ).toMatchObject({ error: "PERIOD_INVALID" });
    expect(resolvePeriod(month(2027, 1), 25, "2026-12-31")).toMatchObject({
      error: "PERIOD_IN_FUTURE",
    });
    expect(
      resolvePeriod(
        { mode: "custom", from: "2025-01-01", to: "2026-01-02" },
        25,
        "2026-12-10",
      ),
    ).toMatchObject({ error: "RANGE_TOO_LARGE" });
    expect(
      resolvePeriod(
        { mode: "custom", from: "2025-01-02", to: "2026-01-02" },
        25,
        "2026-12-10",
      ),
    ).toMatchObject({ ok: true, value: { days: 366 } });
  });

  it("keeps every date it derives inside 2000–2100", () => {
    expect(
      ["1999-12-31", "1900-01-05", "2101-01-01"].map(isDashboardDate),
    ).toEqual([false, false, false]);
    expect(["2000-01-01", "2100-12-31"].map(isDashboardDate)).toEqual([
      true,
      true,
    ]);
    const custom = (from: string, to: string, today = "2026-12-10") =>
      resolvePeriod({ mode: "custom", from, to }, 25, today);
    expect(custom("1900-01-01", "1900-12-31")).toMatchObject({
      error: "PERIOD_INVALID",
    });
    expect(custom("2026-12-01", "2026-12-10", "1900-01-05")).toMatchObject({
      error: "PERIOD_INVALID",
    });
    // The first valid range compares with the same length before it, in 1999.
    expect(custom("2000-01-01", "2000-12-31")).toMatchObject({
      ok: true,
      value: { days: 366, prev: { from: "1998-12-31", to: "1999-12-31" } },
    });
    expect(resolved(month(2000, 1), 25, "2026-12-10").prev).toEqual({
      from: "1999-12-01",
      to: "1999-12-31",
    });
  });
});

describe("stepping forward", () => {
  it("allows the next period only once it has started", () => {
    expect(canStepForward(month(2026, 11), 25, "2026-12-01")).toBe(true);
    expect(canStepForward(month(2026, 12), 25, "2026-12-31")).toBe(false);
    expect(canStepForward(cycle(2026, 12), 25, "2026-12-25")).toBe(false);
    expect(canStepForward(cycle(2026, 12), 25, "2026-12-26")).toBe(true);
  });
});

describe("dashboard settings", () => {
  it("accepts the defaults and refuses values outside their limits", () => {
    expect(dashboardSettingProblem(DEFAULT_DASHBOARD_SETTINGS)).toBeNull();
    for (const [field, value] of [
      ["cutoffDay", 0],
      ["cutoffDay", 32],
      ["soonDays", 2.5],
      ["zoneFullPct", 101],
      ["longerThanUsual", 1],
      ["oldStockDays", Number.NaN],
    ] as const)
      expect(
        dashboardSettingProblem({
          ...DEFAULT_DASHBOARD_SETTINGS,
          [field]: value,
        }),
      ).toBe(field);
    expect(
      dashboardSettingProblem({
        ...DEFAULT_DASHBOARD_SETTINGS,
        longerThanUsual: 1.5,
      }),
    ).toBeNull();
    expect(
      sameDashboardSettings(DEFAULT_DASHBOARD_SETTINGS, {
        ...DEFAULT_DASHBOARD_SETTINGS,
      }),
    ).toBe(true);
  });
});
