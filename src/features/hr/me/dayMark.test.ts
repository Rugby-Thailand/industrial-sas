import { describe, expect, it } from "vitest";

import { markOf } from "./dayMark";

type Day = Parameters<typeof markOf>[0];
const day = (chips: Day["chips"], more: Partial<Day> = {}): Day => ({
  chips,
  plan: { kind: "OFF" } as unknown as Day["plan"],
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  ...more,
});

describe("the one mark of a day", () => {
  it.each<[string, Day, ReturnType<typeof markOf>]>([
    ["no clock-out comes before late", day(["LATE", "MISSING_END"]), "FIX"],
    ["no time at all", day(["MISSING_RECORD"]), "FIX"],
    [
      "a fix that waits comes before what it fixes",
      day(["PENDING_CORRECTION", "MISSING_END"]),
      "WAITING",
    ],
    ["work nobody planned", day(["UNPLANNED_WORK"]), "WAITING"],
    ["absent", day(["ABSENT"]), "ABSENT"],
    ["late and still at work", day(["LATE", "WORKING"]), "LATE"],
    ["minutes late", day(["ON_TIME"], { lateMinutes: 3 }), "LATE"],
    ["late comes before early", day(["LATE", "EARLY_LEAVE"]), "LATE"],
    ["left early", day(["ON_TIME", "EARLY_LEAVE"]), "EARLY"],
    ["leave", day(["LEAVE"]), "LEAVE"],
    [
      "a company holiday",
      day(["NONWORKING"], {
        plan: {
          kind: "HOLIDAY",
          holidayName: "ปีใหม่",
        } as unknown as Day["plan"],
      }),
      "HOLIDAY",
    ],
    ["a day off has none", day(["NONWORKING"]), null],
    ["a fine day", day(["ON_TIME"]), "FINE"],
    ["hours of leave", day(["ON_TIME"], { leaveMinutes: 240 }), "LEAVE"],
    [
      "late for the rest of the day",
      day(["LATE"], { leaveMinutes: 240 }),
      "LATE",
    ],
    [
      "at work after hours of leave",
      day(["ON_TIME", "WORKING"], { leaveMinutes: 240 }),
      null,
    ],
    ["today, at work", day(["ON_TIME", "WORKING"]), null],
    ["today, before the shift", day(["UPCOMING"]), null],
    ["today, not here yet", day(["NOT_CLOCKED_IN"]), null],
  ])("%s", (_case, value, mark) => {
    expect(markOf(value)).toBe(mark);
  });
});
