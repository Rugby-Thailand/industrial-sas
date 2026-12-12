import { describe, expect, it } from "vitest";
import { addDays } from "../hr/calendar";
import {
  SPACE_INSIGHT_RULES,
  buildingSeries,
  forecast,
  heightUse,
  isOftenFull,
  isUnused,
  showsForecast,
  showsHeightUse,
  stackTops,
  windowStats,
  wrongStorageCondition,
} from "./spaceInsights";

const TODAY = "2026-12-12";
/** `count` days ending today, each at `pct(i)` (i = 0 oldest). */
const days = (count: number, pct: (index: number) => number) =>
  Array.from({ length: count }, (_, index) => {
    const value = pct(index);
    return {
      date: addDays(TODAY, index - count + 1),
      peakPct: value,
      lastPct: value,
    };
  });

describe("often full", () => {
  it("needs 10 of the last 30 days at the full threshold, by the day's peak", () => {
    const nine = windowStats(
      days(30, (i) => (i < 9 ? 95 : 70)),
      95,
    );
    expect(nine.fullDays).toBe(9);
    expect(isOftenFull(nine)).toBe(false);
    const ten = windowStats(
      days(30, (i) => (i < 10 ? 95 : 70)),
      95,
    );
    expect(isOftenFull(ten)).toBe(true);
    // The same days under a higher threshold are not full.
    expect(
      isOftenFull(
        windowStats(
          days(30, (i) => (i < 10 ? 95 : 70)),
          96,
        ),
      ),
    ).toBe(false);
  });
});

describe("unused", () => {
  const quiet = windowStats(
    days(29, () => 12),
    95,
  );

  it("is under 20% on every complete day of the month and now", () => {
    expect(isUnused(quiet, 15)).toBe(true);
  });

  it("is not unused once it is busier now or on any day", () => {
    expect(isUnused(quiet, 20)).toBe(false);
    expect(isUnused(quiet, null)).toBe(false);
    expect(
      isUnused(
        windowStats(
          days(29, (i) => (i === 3 ? 21 : 12)),
          95,
        ),
        10,
      ),
    ).toBe(false);
  });

  it("waits for a whole month of history", () => {
    expect(
      isUnused(
        windowStats(
          days(SPACE_INSIGHT_RULES.windowDays - 2, () => 5),
          95,
        ),
        5,
      ),
    ).toBe(false);
  });
});

describe("forecast", () => {
  const points = (count: number, pct: (index: number) => number) =>
    days(count, pct).map(({ date, lastPct }) => ({ date, pct: lastPct }));

  it("stays hidden until 21 days of history", () => {
    expect(
      forecast(
        points(20, (i) => 50 + i),
        TODAY,
        95,
      ),
    ).toEqual({
      kind: "collecting",
      days: 20,
    });
  });

  it("projects a straight-line trend to the full threshold", () => {
    // +0.5 a day from 60%: 89.5% today, 95% in 11 days.
    const result = forecast(
      points(60, (i) => 60 + i * 0.5),
      TODAY,
      95,
    );
    expect(result).toMatchObject({
      kind: "filling",
      daysToFull: 11,
      perWeekPct: 3.5,
      fromPct: 60,
      toPct: 89.5,
      trendPct: 89.5,
    });
    expect(showsForecast(result)).toBe(true);
  });

  it("shows no card when flat, falling, already full or far off", () => {
    expect(
      forecast(
        points(30, () => 70),
        TODAY,
        95,
      ).kind,
    ).toBe("steady");
    expect(
      forecast(
        points(30, (i) => 80 - i),
        TODAY,
        95,
      ).kind,
    ).toBe("steady");
    expect(
      forecast(
        points(30, (i) => 80 + i),
        TODAY,
        95,
      ).kind,
    ).toBe("full");
    // +0.1 a day, at 45.9% today: about 490 days away.
    const far = forecast(
      points(60, (i) => 40 + i * 0.1),
      TODAY,
      95,
    );
    expect(far.kind).toBe("filling");
    expect(showsForecast(far)).toBe(false);
  });

  it("calls a trend already past full today full, not one day away", () => {
    // Climbing 1% a day, then one dip to 90%: the line is at 97.9% today.
    const dipped = points(30, (i) => (i === 29 ? 90 : 70 + i));
    expect(dipped.at(-1)!.pct).toBeLessThan(95);
    expect(forecast(dipped, TODAY, 95)).toEqual({ kind: "full" });
  });
});

describe("building series", () => {
  it("weights each zone's end-of-day level by its floor area", () => {
    const series = buildingSeries([
      {
        areaSqMm: 3,
        days: [{ date: "2026-12-11", peakPct: 100, lastPct: 100 }],
      },
      {
        areaSqMm: 1,
        days: [
          { date: "2026-12-10", peakPct: 50, lastPct: 20 },
          { date: "2026-12-11", peakPct: 0, lastPct: 0 },
        ],
      },
    ]);
    // The 3-unit zone has no row on the 10th: it counts as empty that day.
    expect(series).toEqual([
      { date: "2026-12-10", pct: 5 },
      { date: "2026-12-11", pct: 75 },
    ]);
  });

  it("compares the same zones every day when only some have history", () => {
    // 100 equal zones: 20 hold pallets at 80%, 80 never held one (no rows).
    const zones = Array.from({ length: 100 }, (_, index) => ({
      areaSqMm: 4,
      days: index < 20 ? days(30, () => 80) : [],
    }));
    const series = buildingSeries(zones);
    expect(series).toHaveLength(30);
    expect(series.every(({ pct }) => pct === 16)).toBe(true);
    // Today's live level over the same zones is also 16%: flat, not falling.
    expect(
      forecast([...series.slice(0, -1), { date: TODAY, pct: 16 }], TODAY, 95),
    ).toMatchObject({ kind: "steady", perWeekPct: 0 });
  });
});

describe("height used", () => {
  it("measures stack tops, not the pallets under them", () => {
    expect(
      stackTops([
        { palletId: "p1", zMm: 0, heightMm: 1_000 },
        { palletId: "p2", supportPalletId: "p1", zMm: 1_000, heightMm: 1_100 },
        { palletId: "p3", zMm: 0, heightMm: 1_200 },
        { palletId: "p4", zMm: 0, heightMm: 0 },
      ]),
    ).toEqual([2_100, 1_200]);
  });

  it("flags a building whose stacks reach under half the allowed height", () => {
    const low = heightUse(
      Array.from({ length: 5 }, () => ({ topMm: 1_100, allowedMm: 3_500 })),
    );
    expect(low).toEqual({
      stacks: 5,
      usedPct: 31,
      averageTopMm: 1_100,
      averageAllowedMm: 3_500,
    });
    expect(showsHeightUse(low)).toBe(true);
    // Too few stacks to say, or high enough.
    expect(showsHeightUse(heightUse([{ topMm: 500, allowedMm: 3_500 }]))).toBe(
      false,
    );
    expect(
      showsHeightUse(
        heightUse(
          Array.from({ length: 5 }, () => ({ topMm: 2_000, allowedMm: 3_500 })),
        ),
      ),
    ).toBe(false);
    expect(heightUse([{ topMm: 1_000, allowedMm: 0 }])).toBeNull();
  });
});

describe("wrong storage condition", () => {
  it("follows the placement rule: both named, and different", () => {
    expect(wrongStorageCondition("COOL", "DRY")).toBe(true);
    expect(wrongStorageCondition(" cool ", "COOL")).toBe(false);
    expect(wrongStorageCondition("ANY", "DRY")).toBe(false);
    expect(wrongStorageCondition("COOL", "")).toBe(false);
    expect(wrongStorageCondition("COOL", null)).toBe(false);
  });
});
