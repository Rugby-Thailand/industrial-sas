import { describe, expect, it } from "vitest";
import { evaluateDay } from "./attendance";
import { fromLocal } from "./calendar";
import { distanceMeters, qrWindow, splitQrCode } from "./clockPlace";
import { classifyDay, type LeaveFact, type ResultRow } from "./dayResult";
import {
  deriveOvertime,
  overtimeIneligible,
  resolveIntervals,
  weekOf,
} from "./overtime";
import { rosterPlanFor } from "./roster";
import type { DayPlan } from "./schedule";
import {
  breakMinutesWithin,
  patternIndex,
  periodOn,
  shiftOptionsError,
  type ShiftOptions,
} from "./shiftOptions";
import {
  rulesOn,
  workRuleConfigError,
  type WorkRuleConfig,
} from "./workRuleConfig";

const DATE = "2026-12-14"; // Monday
const OFFSET = 420;
const at = (time: string, nextDay = false) => {
  const [hour, minute] = time.split(":").map(Number);
  return fromLocal(DATE, hour! * 60 + minute! + (nextDay ? 1440 : 0), OFFSET);
};
const plan = (options?: ShiftOptions): DayPlan => ({
  kind: "SCHEDULED",
  startAt: at("09:00"),
  endAt: at("18:00"),
  startTime: "09:00",
  endTime: "18:00",
  endsNextDay: false,
  breakMinutes: 60,
  ...(options === undefined ? {} : { options }),
});
const off = (reason: "UNSCHEDULED" | "HOLIDAY" | "NO_SCHEDULE"): DayPlan => ({
  kind: "NONWORKING",
  reason,
  breakMinutes: 0,
});
const rules: WorkRuleConfig = {
  attendance: {
    lateAfterMinutes: 5,
    veryLateAfterMinutes: 15,
    absentAfterMinutes: 30,
  },
  points: { late: -0.25, veryLate: -0.5, absent: -1, earlyLeave: -0.25 },
};
const day = (
  start: string,
  end = "18:00",
  options?: ShiftOptions,
): ResultRow => ({
  plan: plan(options),
  status: "READY",
  disposition: "WORKED",
  actualStartAt: at(start),
  actualEndAt: at(end),
  workedMinutes: (at(end) - at(start)) / 60_000 - 60,
});

describe("daily result", () => {
  it.each([
    ["09:00", "ON_TIME", 0],
    ["09:04", "ON_TIME", 0],
    ["09:05", "LATE", 5],
    ["09:14", "LATE", 14],
    ["09:15", "VERY_LATE", 15],
    ["09:29", "VERY_LATE", 29],
    ["09:30", "ABSENT", 30],
  ])("arriving %s is %s", (time, classification, lateMinutes) => {
    expect(classifyDay(day(time), rules)).toMatchObject({
      classification,
      lateMinutes,
    });
  });

  it("scores one classification once and adds an early exit", () => {
    expect(classifyDay(day("09:05"), rules)?.penaltyPoints).toBe(-0.25);
    expect(classifyDay(day("09:20"), rules)?.penaltyPoints).toBe(-0.5);
    expect(classifyDay(day("09:20", "17:30"), rules)).toMatchObject({
      earlyLeaveMinutes: 30,
      penaltyPoints: -0.75,
    });
    expect(
      classifyDay(
        { ...day("09:00"), disposition: "ABSENT", workedMinutes: 0 },
        rules,
      ),
    ).toMatchObject({ classification: "ABSENT", penaltyPoints: -1 });
  });

  it("can leave the grace minutes out of the late minutes", () => {
    expect(
      classifyDay(day("09:12"), {
        attendance: {
          ...rules.attendance,
          excludeGraceMinutesFromLate: true,
        },
      })?.lateMinutes,
    ).toBe(7);
  });

  it("records approved leave with or without rules", () => {
    const leave: LeaveFact = { payPercent: 100 };
    const row = { ...day("09:00"), disposition: "LEAVE" as const };
    expect(classifyDay(row, null, leave)).toMatchObject({
      classification: "LEAVE",
      leavePayPercent: 100,
    });
    expect(classifyDay(day("09:20"), null)).toBeUndefined();
    const morning: LeaveFact = {
      payPercent: 100,
      partial: { startAt: at("09:00"), endAt: at("13:00"), minutes: 240 },
    };
    expect(classifyDay(day("13:05"), rules, morning)).toMatchObject({
      classification: "LATE",
      lateMinutes: 5,
      leaveMinutes: 240,
    });
  });

  it("asks an hours shift for hours and a freelance shift for nothing", () => {
    expect(
      classifyDay(
        day("11:00", "18:00", { mode: "HOURS", requiredMinutes: 420 }),
        rules,
      ),
    ).toMatchObject({ classification: "ON_TIME", earlyLeaveMinutes: 60 });
    expect(
      evaluateDay({
        plan: plan({ mode: "FREELANCE" }),
        now: at("23:00"),
        revision: 0,
        pendingCorrection: false,
      }),
    ).toMatchObject({ status: "READY", disposition: "NONWORKING" });
  });
});

describe("work rule versions", () => {
  it("checks order, points and legal minimum rates", () => {
    expect(workRuleConfigError(rules)).toBeNull();
    expect(
      workRuleConfigError({
        attendance: { lateAfterMinutes: 5, veryLateAfterMinutes: 5 },
      }),
    ).toBe("attendance.veryLateAfterMinutes:ORDER");
    expect(
      workRuleConfigError({
        ...rules,
        points: { ...rules.points!, late: -0.255 },
      }),
    ).toBe("points.late");
    const rates = {
      workday: 15_000,
      holidayWork: 10_000,
      holidayWorkUnpaidDay: 20_000,
      holidayOvertime: 30_000,
    };
    expect(
      workRuleConfigError({
        ...rules,
        overtime: { automaticCalculation: true, rates },
      }),
    ).toBeNull();
    expect(
      workRuleConfigError({
        ...rules,
        overtime: { rates: { ...rates, workday: 14_999 } },
      }),
    ).toBe("overtime.rates.workday");
  });

  it("uses the newest active version on or before a date", () => {
    const version = (
      effectiveFrom: string,
      lateAfterMinutes: number,
      status: "ACTIVE" | "VOID" = "ACTIVE",
    ) => ({
      effectiveFrom,
      status,
      rules: { attendance: { lateAfterMinutes } },
    });
    const versions = [
      version("2026-01-01", 5),
      version("2026-06-01", 10),
      version("2026-07-01", 20, "VOID"),
    ];
    const late = (date: string) =>
      rulesOn(versions, date)?.attendance.lateAfterMinutes;
    expect(late("2025-12-31")).toBeUndefined();
    expect(late("2026-05-31")).toBe(5);
    expect(late("2026-08-01")).toBe(10);
  });
});

describe("overtime", () => {
  const request = (start: string, end: string, id = "r1") => ({
    id,
    spans: [{ startAt: at(start), endAt: at(end) }],
  });
  const worked = (start: string, end: string) => ({
    startAt: at(start),
    endAt: at(end),
  });

  it.each([
    [59, 0],
    [60, 60],
    [89, 60],
    [90, 90],
    [150, 120],
  ])("turns %i raw minutes into %i", (raw, payableMinutes) => {
    const [entry] = deriveOvertime({
      plan: plan(),
      actual: { startAt: at("09:00"), endAt: at("18:00") + raw * 60_000 },
      requests: [],
      automatic: true,
      rules: {
        minimumMinutes: 60,
        maximumOutsideShiftMinutes: 120,
        rounding: { direction: "DOWN", intervalMinutes: 30 },
      },
      payType: "MONTHLY",
    });
    expect(entry).toMatchObject({
      source: "AUTOMATIC",
      rateClass: "WORKDAY_OT",
      multiplierBasisPoints: 15_000,
      actualMinutes: raw,
      payableMinutes,
    });
  });

  it("pays only approved time that was worked", () => {
    const derive = (actual?: ReturnType<typeof worked>) =>
      deriveOvertime({
        plan: plan(),
        actual,
        requests: [request("18:00", "20:00")],
        automatic: false,
        rules: undefined,
        payType: "MONTHLY",
      });
    expect(derive(worked("09:00", "19:10"))).toMatchObject([
      { requestedMinutes: 120, actualMinutes: 70, payableMinutes: 70 },
    ]);
    expect(derive()).toMatchObject([
      { requestedMinutes: 120, payableMinutes: 0 },
    ]);
    expect(
      deriveOvertime({
        plan: plan(),
        actual: worked("09:00", "21:00"),
        requests: [],
        automatic: false,
        rules: undefined,
        payType: "MONTHLY",
      }),
    ).toEqual([]);
  });

  it("separates holiday work, holiday overtime and the kinds of day off", () => {
    const derive = (
      reason: "UNSCHEDULED" | "HOLIDAY",
      payType: "MONTHLY" | "DAILY" | null,
    ) =>
      deriveOvertime({
        plan: off(reason),
        actual: worked("08:00", "19:00"),
        requests: [request("08:00", "19:00")],
        automatic: false,
        rules: undefined,
        normalDay: { minutes: 480, breakMinutes: 60 },
        payType,
      });
    expect(derive("UNSCHEDULED", "MONTHLY")).toMatchObject([
      {
        rateClass: "HOLIDAY_WORK",
        multiplierBasisPoints: 10_000,
        payableMinutes: 480,
      },
      {
        rateClass: "HOLIDAY_OT",
        multiplierBasisPoints: 30_000,
        payableMinutes: 120,
      },
    ]);
    expect(derive("UNSCHEDULED", "DAILY")[0]!.multiplierBasisPoints).toBe(
      20_000,
    );
    expect(derive("HOLIDAY", "DAILY")[0]!.multiplierBasisPoints).toBe(10_000);
    expect(derive("UNSCHEDULED", null)[0]).toMatchObject({
      multiplierBasisPoints: 10_000,
      unpaidDayMultiplierBasisPoints: 20_000,
    });
    expect(derive("HOLIDAY", null)[0]).not.toHaveProperty(
      "unpaidDayMultiplierBasisPoints",
    );
  });

  it("never invents overtime without a known plan", () => {
    expect(
      deriveOvertime({
        plan: off("NO_SCHEDULE"),
        actual: worked("08:00", "19:00"),
        requests: [],
        automatic: true,
        rules: undefined,
        payType: "MONTHLY",
      }),
    ).toEqual([]);
  });

  it("refuses empty, reversed and overlapping intervals", () => {
    const interval = (startTime: string, endTime: string) => ({
      startTime,
      endTime,
      endsNextDay: false,
    });
    const resolve = (...rows: ReturnType<typeof interval>[]) =>
      resolveIntervals(DATE, rows, OFFSET);
    expect(resolve().ok).toBe(false);
    expect(resolve(interval("18:00", "18:00")).ok).toBe(false);
    expect(
      resolve(interval("18:00", "19:00"), interval("18:30", "19:30")),
    ).toMatchObject({ error: { code: "OT_INTERVALS_OVERLAP" } });
    const two = resolve(interval("19:00", "20:00"), interval("18:00", "19:00"));
    expect(two.ok && two.value.intervals[0]!.startTime).toBe("18:00");
  });

  it("applies probation, tenure and excluded groups", () => {
    const employee = { hiredOn: "2026-09-15", groupKeys: ["level:a"] };
    expect(overtimeIneligible({ minimumTenureDays: 91 }, employee, DATE)).toBe(
      "OT_TENURE",
    );
    expect(
      overtimeIneligible({ minimumTenureDays: 90 }, employee, DATE),
    ).toBeNull();
    expect(
      overtimeIneligible(
        { requirePassedProbation: true },
        { ...employee, probationEndsOn: DATE },
        DATE,
      ),
    ).toBe("OT_PROBATION");
    expect(
      overtimeIneligible({ excludedGroupKeys: ["level:a"] }, employee, DATE),
    ).toBe("OT_GROUP_EXCLUDED");
    expect(weekOf("2026-12-20")).toEqual({ from: DATE, to: "2026-12-20" });
  });
});

describe("shift options", () => {
  const times = {
    startTime: "09:00",
    endTime: "18:00",
    endsNextDay: false,
    breakMinutes: 60,
  };
  const valid = () => true;
  const breaks = (...pairs: [string, string][]) =>
    pairs.map(([startTime, endTime]) => ({ startTime, endTime }));

  it("wants ordered break windows that add up to the break", () => {
    const check = (...pairs: [string, string][]) =>
      shiftOptionsError(times, { breaks: breaks(...pairs) }, undefined, valid);
    expect(check(["12:00", "12:45"], ["15:00", "15:15"])).toBeNull();
    for (const bad of [
      [["12:00", "12:30"]],
      [
        ["15:00", "15:15"],
        ["12:00", "12:45"],
      ],
      [
        ["12:00", "12:45"],
        ["12:30", "12:45"],
      ],
      [["17:30", "18:30"]],
    ] as [string, string][][])
      expect(check(...bad)).toMatchObject({ code: "SHIFT_BREAKS_INVALID" });
  });

  it("takes only the break that fell inside the worked time", () => {
    const withBreak = plan({ breaks: breaks(["12:00", "13:00"]) });
    expect(breakMinutesWithin(withBreak, at("09:00"), at("12:30"))).toBe(30);
    expect(breakMinutesWithin(plan(), at("09:00"), at("12:30"))).toBe(60);
  });

  it("chooses a period by weekday and week of the month", () => {
    const periods = [
      { ...times, weekdays: [1, 2, 3, 4, 5] },
      { ...times, startTime: "10:00", weekdays: [6], weeks: [1, 3] },
    ];
    expect(shiftOptionsError(times, undefined, periods, valid)).toBeNull();
    expect(periodOn(periods, "2026-12-05")?.startTime).toBe("10:00");
    expect(periodOn(periods, "2026-12-12")).toBeNull();
    expect(
      shiftOptionsError(
        times,
        undefined,
        [...periods, { ...times, weekdays: [6], weeks: [3] }],
        valid,
      ),
    ).toMatchObject({ code: "SHIFT_PERIODS_INVALID" });
  });

  it("repeats a pattern from its first day in both directions", () => {
    expect(patternIndex(3, DATE, DATE)).toBe(0);
    expect(patternIndex(3, DATE, "2026-12-18")).toBe(1);
    expect(patternIndex(3, DATE, "2026-12-13")).toBe(2);
    expect(patternIndex(3, DATE, DATE, 2)).toBe(2);
  });

  it("carries the options of an assigned shift into the plan", () => {
    const options = { mode: "HOURS", requiredMinutes: 480 } as const;
    expect(
      rosterPlanFor({
        date: DATE,
        schedule: undefined,
        holidayName: undefined,
        offsetMinutes: OFFSET,
        assignment: {
          kind: "SHIFT",
          revision: 1,
          shiftId: "s",
          shiftCode: "S",
          shiftVersion: 1,
          times,
          options,
        },
      }),
    ).toMatchObject({ kind: "SCHEDULED", options });
  });
});

describe("clock places", () => {
  it("measures distance and reads a code", () => {
    const place = { latitude: 13.7563, longitude: 100.5018 };
    expect(distanceMeters(place, place)).toBe(0);
    const north = { ...place, latitude: place.latitude + 0.00135 };
    expect(distanceMeters(place, north)).toBeGreaterThan(145);
    expect(distanceMeters(place, north)).toBeLessThan(155);
    expect(qrWindow(59_999)).toBe(1);
    expect(splitQrCode("place1.abc")).toBeNull();
    expect(splitQrCode(`place1.${"a".repeat(64)}`)?.placeId).toBe("place1");
  });
});
