import { describe, expect, it } from "vitest";

import { axisOf, dayMarks, hourName, share, type LineDay } from "./dayLine";

const ZONE = "Asia/Bangkok";
const at = (date: string, time: string) =>
  Date.parse(`${date}T${time}:00+07:00`);
const DAY = "2026-12-25";
const day = (patch: Partial<LineDay> = {}): LineDay => ({
  date: DAY,
  chips: ["WORKED"],
  plan: {
    kind: "SCHEDULED",
    startAt: at(DAY, "08:00"),
    endAt: at(DAY, "17:00"),
    startTime: "08:00",
    endTime: "17:00",
  },
  startAt: null,
  endAt: null,
  ...patch,
});
const NOW = at(DAY, "09:14");
const marks = (patch: Partial<LineDay>, now = NOW) =>
  dayMarks(day(patch), ZONE, now).map(
    ({ kind, from, to }) => `${kind} ${from}-${to}`,
  );

describe("the marks of a day", () => {
  it("draws the shift, lateness and the work so far", () => {
    expect(
      marks({
        chips: ["LATE", "WORKING"],
        startAt: at(DAY, "08:21"),
        lateMinutes: 21,
      }),
    ).toEqual(["SHIFT 480-1020", "LATE 480-501", "WORKED 501-554"]);
  });

  it("shows a missing end up to the planned one, never as worked", () => {
    expect(
      marks({ chips: ["MISSING_END"], startAt: at(DAY, "07:58") }),
    ).toEqual(["SHIFT 480-1020", "MISSING 478-1020"]);
    // Came after the shift was over: the end is unknown, not negative.
    expect(
      marks({ chips: ["MISSING_END"], startAt: at(DAY, "18:00") }),
    ).toEqual(["SHIFT 480-1020", "MISSING 1080-1320"]);
  });

  it("tells leave from nobody there", () => {
    expect(marks({ chips: ["LEAVE"] })).toEqual(["LEAVE 480-1020"]);
    expect(
      marks({ chips: ["PENDING_CORRECTION"], waiting: { kind: "LEAVE" } }),
    ).toEqual(["LEAVE 480-1020"]);
    for (const chip of ["NOT_CLOCKED_IN", "MISSING_RECORD", "ABSENT"] as const)
      expect(marks({ chips: [chip] })).toEqual(["NOBODY 480-1020"]);
  });

  it("lets a night shift run past midnight on its own day", () => {
    const plan = {
      kind: "SCHEDULED" as const,
      startAt: at(DAY, "20:00"),
      endAt: at("2026-12-26", "05:00"),
      startTime: "20:00",
      endTime: "05:00",
    };
    expect(
      marks(
        { plan, chips: ["WORKING"], startAt: at(DAY, "19:55") },
        at("2026-12-26", "01:30"),
      ),
    ).toEqual(["SHIFT 1200-1740", "WORKED 1195-1530"]);
  });

  it("draws nothing on a day off", () => {
    expect(
      marks({ plan: { kind: "NONWORKING" }, chips: ["NONWORKING"] }),
    ).toEqual([]);
  });
});

describe("the axis", () => {
  it("runs from the earliest to the latest time shown", () => {
    const axis = axisOf([{ kind: "SHIFT", from: 480, to: 1020 }]);
    expect(axis.ticks.map(hourName)).toEqual(["06", "09", "12", "15", "18"]);
    const wide = axisOf([
      { kind: "SHIFT", from: 480, to: 1020 },
      { kind: "SHIFT", from: 1200, to: 1740 },
    ]);
    expect(wide.ticks.map(hourName)).toEqual([
      "06",
      "09",
      "12",
      "15",
      "18",
      "21",
      "00",
      "03",
      "06",
    ]);
  });

  it("names every other step when a line is longer than a day", () => {
    const axis = axisOf([{ kind: "WORKED", from: 0, to: 1800 }]);
    expect(axis.ticks.map(hourName)).toEqual([
      "00",
      "06",
      "12",
      "18",
      "00",
      "06",
    ]);
  });

  it("is an ordinary day when nobody has a shift", () => {
    expect(axisOf([])).toMatchObject({ from: 360, to: 1080 });
  });

  it("keeps a mark outside it at the edge", () => {
    const axis = axisOf([{ kind: "SHIFT", from: 480, to: 1020 }]);
    expect(share(axis, 0)).toBe(0);
    expect(share(axis, 720)).toBe(50);
    expect(share(axis, 9999)).toBe(100);
  });
});
