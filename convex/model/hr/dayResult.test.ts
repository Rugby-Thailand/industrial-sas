import { describe, expect, it } from "vitest";
import { fromLocal } from "./calendar";
import {
  arrivalResult,
  classifyDay,
  partialLeaveSpan,
  type ResultRow,
} from "./dayResult";
import type { DayPlan } from "./schedule";
import type { WorkRuleConfig } from "./workRuleConfig";

const DATE = "2026-12-21";
const OFFSET = 420;
const at = (time: string, nextDay = false) => {
  const [hour, minute] = time.split(":").map(Number);
  return fromLocal(DATE, hour! * 60 + minute! + (nextDay ? 1440 : 0), OFFSET);
};
const day: DayPlan = {
  kind: "SCHEDULED",
  startAt: at("08:00"),
  endAt: at("17:00"),
  startTime: "08:00",
  endTime: "17:00",
  endsNextDay: false,
  breakMinutes: 60,
};
const night: DayPlan = {
  kind: "SCHEDULED",
  startAt: at("22:00"),
  endAt: at("06:00", true),
  startTime: "22:00",
  endTime: "06:00",
  endsNextDay: true,
  breakMinutes: 60,
};
const points = { late: -0.25, veryLate: -0.5, absent: -1, earlyLeave: -0.25 };
const graceLeftOut: WorkRuleConfig = {
  attendance: {
    lateAfterMinutes: 5,
    veryLateAfterMinutes: 15,
    excludeGraceMinutesFromLate: true,
  },
  points,
};
const worked = (plan: DayPlan, startAt: number, endAt: number): ResultRow => ({
  plan,
  status: "READY",
  disposition: "WORKED",
  actualStartAt: startAt,
  actualEndAt: endAt,
  workedMinutes: (endAt - startAt) / 60_000 - 60,
});

describe("late minutes with the grace left out", () => {
  it.each([
    ["08:05", "ON_TIME", 0],
    ["08:06", "LATE", 1],
    ["08:15", "VERY_LATE", 10],
  ])("arriving %s is %s by %i minutes", (time, classification, minutes) => {
    expect(arrivalResult(day, at(time), graceLeftOut.attendance)).toEqual({
      classification,
      lateMinutes: minutes,
    });
  });

  it("charges no points for arriving exactly at the grace limit", () => {
    expect(
      classifyDay(worked(day, at("08:05"), at("17:00")), graceLeftOut),
    ).toMatchObject({
      classification: "ON_TIME",
      lateMinutes: 0,
      penaltyPoints: 0,
    });
  });
});

describe("part-day leave on an overnight shift", () => {
  const morning = { startTime: "02:00", endTime: "06:00", endsNextDay: false };

  it("places hours after midnight on the shift's next morning", () => {
    expect(partialLeaveSpan(DATE, morning, night, OFFSET)).toEqual({
      startAt: at("02:00", true),
      endAt: at("06:00", true),
    });
    // A day shift, or leave before midnight, stays on the date.
    expect(partialLeaveSpan(DATE, morning, day, OFFSET)).toEqual({
      startAt: at("02:00"),
      endAt: at("06:00"),
    });
    expect(
      partialLeaveSpan(
        DATE,
        { startTime: "22:00", endTime: "02:00", endsNextDay: true },
        night,
        OFFSET,
      ),
    ).toEqual({ startAt: at("22:00"), endAt: at("02:00", true) });
  });

  it("does not count leave after midnight as leaving early", () => {
    const span = partialLeaveSpan(DATE, morning, night, OFFSET)!;
    const leave = { payPercent: 100, partial: { ...span, minutes: 240 } };
    expect(
      classifyDay(
        worked(night, at("21:58"), at("02:00", true)),
        { attendance: { lateAfterMinutes: 5 }, points },
        leave,
      ),
    ).toMatchObject({
      classification: "ON_TIME",
      earlyLeaveMinutes: 0,
      penaltyPoints: 0,
      leaveMinutes: 240,
    });
  });
});
