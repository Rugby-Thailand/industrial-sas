import { describe, expect, it } from "vitest";
import { steadyZoneDay, zoneDayAfterChange } from "./dailyHistory";
import {
  daysInMonth,
  fullDays,
  monthOf,
  monthsBetween,
  recordedDays,
  sameSlots,
  withDays,
} from "./zoneMonths";

const day = (pct: number) => steadyZoneDay({ pct, held: 1 });

describe("months", () => {
  it("names business months and their lengths", () => {
    expect(monthOf("2026-12-31")).toBe("2026-12");
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-12")).toBe(31);
  });

  it("lists every month of a range, across the year boundary", () => {
    expect(monthsBetween("2026-11-26", "2027-01-05")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
    ]);
    expect(monthsBetween("2026-12-10", "2026-12-10")).toEqual(["2026-12"]);
    expect(monthsBetween("2026-12-10", "2026-12-01")).toEqual([]);
  });
});

describe("withDays", () => {
  it("starts a month with an empty slot for each day", () => {
    const slots = withDays("2027-02", null, [
      { date: "2027-02-28", day: day(40) },
    ]);
    expect(slots.peakPcts).toHaveLength(28);
    expect(slots.peakPcts.at(-1)).toBe(40);
    expect(slots.peakPcts.slice(0, 27).every((value) => value === null)).toBe(
      true,
    );
  });

  it("replaces a day each time its row changes, so the month stays exact", () => {
    // 09:00 the zone fills to 96%, 15:00 it drops back to 60%.
    const morning = zoneDayAfterChange(
      null,
      { pct: 50, held: 1 },
      { pct: 96, held: 2 },
    );
    const afternoon = zoneDayAfterChange(
      morning,
      { pct: 96, held: 2 },
      { pct: 60, held: 1 },
    );
    let slots = withDays("2026-12", null, [
      { date: "2026-12-10", day: morning },
    ]);
    slots = withDays("2026-12", slots, [
      { date: "2026-12-10", day: afternoon },
    ]);
    expect(slots.peakPcts[9]).toBe(96);
    expect(slots.lastPcts[9]).toBe(60);
    // Written again unchanged: the same slots.
    expect(
      sameSlots(
        slots,
        withDays("2026-12", slots, [{ date: "2026-12-10", day: afternoon }]),
      ),
    ).toBe(true);
  });

  it("ignores days of another month", () => {
    const slots = withDays("2026-12", null, [
      { date: "2026-11-30", day: day(90) },
    ]);
    expect(slots.peakPcts.every((value) => value === null)).toBe(true);
  });
});

describe("reading months", () => {
  const rows = [
    {
      month: "2026-12",
      ...withDays("2026-12", null, [
        { date: "2026-12-01", day: day(97) },
        { date: "2026-12-02", day: day(80) },
      ]),
    },
    {
      month: "2026-11",
      ...withDays("2026-11", null, [{ date: "2026-11-30", day: day(95) }]),
    },
  ];

  it("returns the recorded days of a range in date order", () => {
    expect(recordedDays(rows, "2026-11-30", "2026-12-01")).toEqual([
      { date: "2026-11-30", peakPct: 95, lastPct: 95 },
      { date: "2026-12-01", peakPct: 97, lastPct: 97 },
    ]);
  });

  it("counts full days against the threshold it is given", () => {
    const days = recordedDays(rows, "2026-11-01", "2026-12-31");
    expect(fullDays(days, 95)).toBe(2);
    // A changed setting re-counts the same stored days.
    expect(fullDays(days, 96)).toBe(1);
    expect(fullDays(days, 80)).toBe(3);
  });
});
