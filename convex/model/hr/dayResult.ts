/**
 * The daily result frozen with a closed period: one classification, late and
 * early minutes and points. Thresholds are inclusive: with 5/15/30, arriving
 * 4 minutes late is on time, 5 late, 15 very late and 30 absent. When the
 * grace minutes are left out of late minutes, 5 is on time and 6 is late by
 * 1, so LATE never carries 0 minutes. Whole minutes only; seconds never
 * round up. Early leave has no grace: any whole minute early counts.
 *
 * ABSENT by lateness keeps the day's worked minutes: it is a status and a
 * score, not a statement that no work was done.
 */
import type { DayStatus, Disposition } from "./attendance";
import {
  MS_PER_DAY,
  MS_PER_MINUTE,
  fromLocal,
  parseLocalTime,
  type IsoDate,
} from "./calendar";
import { rangeMinutes, type TimeRange } from "./requestRules";
import type { DayPlan } from "./schedule";
import { roundPoints, type WorkRuleConfig } from "./workRuleConfig";

export type DayClassification =
  "ON_TIME" | "LATE" | "VERY_LATE" | "ABSENT" | "LEAVE" | "NONWORKING";

export interface DayResult {
  readonly classification: DayClassification;
  readonly lateMinutes: number;
  readonly earlyLeaveMinutes: number;
  readonly penaltyPoints: number;
  readonly leavePayPercent?: number;
  readonly leaveMinutes?: number;
}
/** Approved leave on the date; `partial` when it covers part of the day. */
export interface LeaveFact {
  readonly payPercent: number;
  readonly partial?: {
    readonly startAt: number;
    readonly endAt: number;
    readonly minutes: number;
  };
}
/**
 * Where part-day leave on a date falls. Hours after midnight of an overnight
 * shift belong to the shift's start date, as leave planning accepts them:
 * 02:00–06:00 on a 22:00–06:00 shift is the next morning, not 20 hours early.
 */
export function partialLeaveSpan(
  date: IsoDate,
  range: TimeRange,
  plan: {
    readonly startAt?: number | undefined;
    readonly endsNextDay?: boolean | undefined;
  },
  offsetMinutes: number,
): { readonly startAt: number; readonly endAt: number } | null {
  const minutes = rangeMinutes(range);
  const start = parseLocalTime(range.startTime);
  if (minutes === null || start === null) return null;
  let startAt = fromLocal(date, start, offsetMinutes);
  if (
    plan.endsNextDay === true &&
    plan.startAt !== undefined &&
    startAt < plan.startAt
  )
    startAt += MS_PER_DAY;
  return { startAt, endAt: startAt + minutes * MS_PER_MINUTE };
}

export interface ResultRow {
  readonly plan: DayPlan;
  readonly status: DayStatus;
  readonly disposition: Disposition | null;
  readonly actualStartAt?: number | undefined;
  readonly actualEndAt?: number | undefined;
  readonly workedMinutes: number;
}

const minutes = (from: number, to: number) =>
  Math.max(0, Math.floor((to - from) / MS_PER_MINUTE));

/** The part of the shift the employee owes after approved partial leave. */
function owedSpan(
  plan: Extract<DayPlan, { kind: "SCHEDULED" }>,
  leave: LeaveFact | undefined,
) {
  let { startAt, endAt } = plan;
  const partial = leave?.partial;
  if (partial !== undefined) {
    if (partial.startAt <= startAt && partial.endAt > startAt)
      startAt = Math.min(partial.endAt, endAt);
    if (partial.endAt >= endAt && partial.startAt < endAt)
      endAt = Math.max(partial.startAt, startAt);
  }
  return { startAt, endAt };
}

/** Minutes late on arrival and the class they fall in. */
export function arrivalResult(
  plan: DayPlan,
  arrivedAt: number,
  attendance: WorkRuleConfig["attendance"],
  leave?: LeaveFact,
): {
  readonly classification: "ON_TIME" | "LATE" | "VERY_LATE" | "ABSENT";
  readonly lateMinutes: number;
} {
  const mode = plan.kind === "SCHEDULED" ? plan.options?.mode : "FREELANCE";
  if (plan.kind !== "SCHEDULED" || mode === "HOURS" || mode === "FREELANCE")
    return { classification: "ON_TIME", lateMinutes: 0 };
  const late = minutes(owedSpan(plan, leave).startAt, arrivedAt);
  const exclude = attendance.excludeGraceMinutesFromLate === true;
  // With the grace left out, arriving exactly at it would be late by 0
  // minutes and still cost points: late starts one minute past it.
  if (
    late === 0 ||
    late < attendance.lateAfterMinutes ||
    (exclude && late === attendance.lateAfterMinutes)
  )
    return { classification: "ON_TIME", lateMinutes: 0 };
  const { veryLateAfterMinutes: very, absentAfterMinutes: absent } = attendance;
  return {
    classification:
      absent !== undefined && late >= absent
        ? "ABSENT"
        : very !== undefined && late >= very
          ? "VERY_LATE"
          : "LATE",
    lateMinutes: exclude ? late - attendance.lateAfterMinutes : late,
  };
}

/**
 * The result of a finished day, or undefined while it is open or when there
 * is nothing to say: without rules only approved leave is recorded.
 */
export function classifyDay(
  row: ResultRow,
  rules: WorkRuleConfig | null,
  leave?: LeaveFact,
): DayResult | undefined {
  if (row.status !== "READY" || row.disposition === null) return undefined;
  const paid =
    leave === undefined
      ? {}
      : {
          leavePayPercent: leave.payPercent,
          ...(leave.partial === undefined
            ? {}
            : { leaveMinutes: leave.partial.minutes }),
        };
  const none = { lateMinutes: 0, earlyLeaveMinutes: 0, penaltyPoints: 0 };
  if (row.disposition === "LEAVE")
    return rules === null && leave === undefined
      ? undefined
      : Object.freeze({ classification: "LEAVE", ...none, ...paid });
  if (rules === null) {
    // A part-day leave still has to reach pay.
    if (leave === undefined) return undefined;
    return Object.freeze({
      classification:
        row.disposition === "WORKED" ? "ON_TIME" : row.disposition,
      ...none,
      ...paid,
    });
  }
  const { points } = rules;
  if (row.disposition === "NONWORKING")
    return Object.freeze({ classification: "NONWORKING", ...none, ...paid });
  if (row.disposition === "ABSENT")
    return Object.freeze({
      classification: "ABSENT",
      ...none,
      penaltyPoints: points?.absent ?? 0,
      ...paid,
    });
  if (
    row.plan.kind !== "SCHEDULED" ||
    row.actualStartAt === undefined ||
    row.actualEndAt === undefined
  )
    return Object.freeze({ classification: "ON_TIME", ...none, ...paid });
  const arrival = arrivalResult(
    row.plan,
    row.actualStartAt,
    rules.attendance,
    leave,
  );
  const mode = row.plan.options?.mode;
  const early =
    mode === "FREELANCE"
      ? 0
      : mode === "HOURS"
        ? Math.max(
            0,
            (row.plan.options?.requiredMinutes ?? 0) -
              row.workedMinutes -
              (leave?.partial?.minutes ?? 0),
          )
        : minutes(row.actualEndAt, owedSpan(row.plan, leave).endAt);
  const score =
    (arrival.classification === "LATE"
      ? (points?.late ?? 0)
      : arrival.classification === "VERY_LATE"
        ? (points?.veryLate ?? 0)
        : arrival.classification === "ABSENT"
          ? (points?.absent ?? 0)
          : 0) + (early > 0 ? (points?.earlyLeave ?? 0) : 0);
  return Object.freeze({
    ...arrival,
    earlyLeaveMinutes: early,
    penaltyPoints: roundPoints(score),
    ...paid,
  });
}
