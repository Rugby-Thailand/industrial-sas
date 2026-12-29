import { describe, expect, it } from "vitest";

import {
  chosenRange,
  datesOf,
  isMonth,
  readRange,
  turnRange,
  untilToday,
  writeRange,
} from "./sheetRange";

const TODAY = "2026-12-29";
const MONTH = { from: "2026-12-01", to: "2026-12-31" };
const PERIOD = { from: "2026-11-26", to: "2026-12-25" };

describe("the days of the month view", () => {
  it.each([
    ["nothing", { from: "", to: "" }],
    ["no dates", { from: "x", to: "y" }],
    ["an end before the start", { from: "2026-12-08", to: "2026-12-01" }],
    ["more than 31 days", { from: "2026-10-01", to: "2026-11-01" }],
    ["only days to come", { from: "2027-01-01", to: "2027-01-31" }],
  ])("are the month of today for a link with %s", (_what, asked) => {
    expect(readRange(asked, TODAY)).toEqual(MONTH);
  });

  it("may be a pay period, and need no address when they are this month", () => {
    expect(readRange(PERIOD, TODAY)).toEqual(PERIOD);
    expect(writeRange(PERIOD, TODAY)).toEqual(PERIOD);
    expect(writeRange(MONTH, TODAY)).toEqual({ from: "", to: "" });
    expect(isMonth(MONTH)).toBe(true);
    expect(isMonth(PERIOD)).toBe(false);
  });

  it("stay the month when it is chosen again, or up to today", () => {
    const soFar = { from: MONTH.from, to: TODAY };
    expect(chosenRange(soFar, MONTH, TODAY)).toEqual(MONTH);
    expect(chosenRange(soFar, PERIOD, TODAY)).toEqual(MONTH);
    expect(turnRange(chosenRange(soFar, MONTH, TODAY), -1)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    // A pay period that is not over yet keeps its end too.
    const now = { from: "2026-12-26", to: "2027-01-25" };
    expect(chosenRange({ from: now.from, to: TODAY }, now, TODAY)).toEqual(now);
    const week = { from: "2026-12-07", to: "2026-12-11" };
    expect(chosenRange(week, MONTH, TODAY)).toEqual(week);
  });

  it("turn to the same days of another month, never more than 31", () => {
    expect(turnRange(MONTH, -1)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(turnRange(PERIOD, 1)).toEqual({
      from: "2026-12-26",
      to: "2027-01-25",
    });
    // February has no 30th.
    expect(turnRange({ from: "2026-12-30", to: "2027-01-29" }, 2)).toEqual({
      from: "2027-02-28",
      to: "2027-03-29",
    });
    expect(datesOf(turnRange(PERIOD, 1))).toHaveLength(31);
  });

  it("are read up to today and drawn to the end", () => {
    expect(untilToday(MONTH, TODAY)).toEqual({ from: MONTH.from, to: TODAY });
    expect(untilToday(PERIOD, TODAY)).toEqual(PERIOD);
    expect(datesOf(MONTH).at(-1)).toBe("2026-12-31");
  });
});
