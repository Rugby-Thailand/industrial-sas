import { describe, expect, it } from "vitest";
import { resolveProposedInterval } from "./attendance";
import { fromLocal } from "./calendar";
import { planFor } from "./schedule";
import {
  startBelongsToDate,
  typedEnd,
  typedStart,
  typedTime,
} from "./typedTime";

const DATE = "2026-12-22";
const OFFSET = 420;
const plan = (startTime: string, endTime: string, endsNextDay = false) =>
  planFor({
    date: DATE,
    schedule: {
      workDays: [1, 2, 3, 4, 5, 6, 7],
      startTime,
      endTime,
      endsNextDay,
      breakMinutes: 60,
    },
    holidayName: undefined,
    offsetMinutes: OFFSET,
  });
const clock = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** `[shift, typed]` and the minutes of the date the two times become. */
const CASES = [
  ["day shift", ["08:00", "17:00"], ["07:45", "17:30"], [465, 1050]],
  [
    "day shift, over midnight",
    ["08:00", "17:00"],
    ["10:00", "00:30"],
    [600, 1470],
  ],
  ["night shift", ["20:00", "05:00"], ["19:50", "05:10"], [1190, 1750]],
  ["night shift, late", ["20:00", "05:00"], ["01:00", "05:00"], [1500, 1740]],
  [
    "night shift, left before midnight",
    ["20:00", "05:00"],
    ["20:00", "23:00"],
    [1200, 1380],
  ],
  ["until midnight", ["16:00", "00:00"], ["15:50", "00:05"], [950, 1445]],
  ["from midnight", ["00:00", "08:00"], ["23:45", "08:00"], [-15, 480]],
  ["from midnight, on time", ["00:00", "08:00"], ["00:00", "08:00"], [0, 480]],
  [
    "from midnight, away before it",
    ["00:00", "08:00"],
    ["23:00", "23:50"],
    [-60, -10],
  ],
  ["early morning", ["05:00", "13:00"], ["04:30", "13:00"], [270, 780]],
] as const;

describe("typed times", () => {
  it.each(CASES)("%s", (_name, [from, to], [start, end], expected) => {
    const night = clock(to) <= clock(from);
    const shift = {
      from: clock(from),
      to: clock(to) + (night ? 1440 : 0),
    };
    const startAt = typedStart(clock(start), shift);
    const endAt = typedEnd(clock(end), startAt);
    expect([startAt, endAt]).toEqual(expected);
    // The server takes what the forms send, and means the same instants.
    const sent = { start: typedTime(startAt), end: typedTime(endAt) };
    const planned = plan(from, to, night);
    expect(startBelongsToDate(planned, DATE, OFFSET, sent.start)).toBe(true);
    expect(
      resolveProposedInterval({
        businessDate: DATE,
        offsetMinutes: OFFSET,
        now: fromLocal("2026-12-24", 0, OFFSET),
        ...sent,
      }),
    ).toEqual({
      ok: true,
      value: {
        startAt: fromLocal(DATE, startAt, OFFSET),
        endAt: fromLocal(DATE, endAt, OFFSET),
      },
    });
  });

  it("stays on the date without a shift", () => {
    expect(typedStart(clock("22:00"), null)).toBe(1320);
    expect(typedEnd(clock("06:00"), 1320)).toBe(1800);
  });

  it("leaves another date's start to that date", () => {
    const day = plan("08:00", "17:00");
    const night = plan("20:00", "05:00", true);
    const belongs = (minutes: number, planned = day) =>
      startBelongsToDate(planned, DATE, OFFSET, typedTime(minutes));
    expect(belongs(1500)).toBe(false);
    expect(belongs(-60)).toBe(false);
    expect(belongs(1740, night)).toBe(false);
    expect(belongs(1739, night)).toBe(true);
    expect(belongs(-15, plan("00:00", "08:00"))).toBe(true);
  });
});
