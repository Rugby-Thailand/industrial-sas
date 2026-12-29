/**
 * The status chips of one employee date, finished or still running, and the
 * totals and rankings built from them. Chips combine: a day can be LATE and
 * MISSING_END at once, so counts of chips may exceed the number of days.
 */
import { arrivalResult, type LeaveFact } from "./dayResult";
import type { PeriodRow } from "./period";
import { roundPoints, type WorkRuleConfig } from "./workRuleConfig";

export const TIME_CHIPS = Object.freeze([
  "ON_TIME",
  "LATE",
  "VERY_LATE",
  "ABSENT",
  "LEAVE",
  "NONWORKING",
  "EARLY_LEAVE",
  /** Finished without work rules: present, but never judged. */
  "WORKED",
  "WORKING",
  "UPCOMING",
  /** The shift has started and nobody clocked in yet. */
  "NOT_CLOCKED_IN",
  "MISSING_RECORD",
  "MISSING_END",
  "UNPLANNED_WORK",
  "PENDING_CORRECTION",
  "NEEDS_REVIEW",
] as const);
export type TimeChip = (typeof TIME_CHIPS)[number];

export type StatusRow = Pick<
  PeriodRow,
  | "plan"
  | "status"
  | "issue"
  | "disposition"
  | "originalStartAt"
  | "actualStartAt"
  | "workedMinutes"
  | "result"
>;

export interface TimeStatus {
  readonly chips: readonly TimeChip[];
  readonly lateMinutes: number;
  readonly earlyLeaveMinutes: number;
  readonly penaltyPoints: number;
}

export function timeStatus(
  row: StatusRow,
  now: number,
  rules: WorkRuleConfig | null,
  leave?: LeaveFact,
): TimeStatus {
  const { result } = row;
  if (result !== undefined)
    return {
      chips: [
        result.classification,
        ...(result.earlyLeaveMinutes > 0 ? (["EARLY_LEAVE"] as const) : []),
      ],
      lateMinutes: result.lateMinutes,
      earlyLeaveMinutes: result.earlyLeaveMinutes,
      penaltyPoints: result.penaltyPoints,
    };
  const none = { lateMinutes: 0, earlyLeaveMinutes: 0, penaltyPoints: 0 };
  if (row.status === "READY")
    return { chips: [row.disposition ?? "NEEDS_REVIEW"], ...none };
  // An open day is already late or not; points wait until it is finished.
  const started = row.actualStartAt ?? row.originalStartAt;
  const arrival =
    rules === null || started === undefined
      ? undefined
      : arrivalResult(row.plan, started, rules.attendance, leave);
  const open: TimeChip =
    row.status === "IN_PROGRESS"
      ? "WORKING"
      : row.status === "UPCOMING"
        ? row.plan.kind === "SCHEDULED" &&
          now >=
            (leave?.partial?.startAt === row.plan.startAt
              ? leave.partial.endAt
              : row.plan.startAt)
          ? "NOT_CLOCKED_IN"
          : "UPCOMING"
        : row.issue === "MISSING_RECORD" ||
            row.issue === "MISSING_END" ||
            row.issue === "UNPLANNED_WORK" ||
            row.issue === "PENDING_CORRECTION"
          ? row.issue
          : "NEEDS_REVIEW";
  return {
    chips: [
      ...(arrival === undefined || row.plan.kind !== "SCHEDULED"
        ? []
        : [arrival.classification]),
      open,
    ],
    ...none,
    lateMinutes: arrival?.lateMinutes ?? 0,
  };
}

/** Where a person stands today, in the order that decides between them. */
export const TIME_GROUPS = Object.freeze([
  "FIX",
  "AWAY",
  "LATE",
  "IN",
  "LATER",
  /** Nothing planned: listed with everybody, never counted on its own. */
  "OFF",
] as const);
export type TimeGroup = (typeof TIME_GROUPS)[number];

/** Every chip has a group, so a new chip cannot vanish from the counts. */
const GROUP_OF_CHIP: Readonly<Record<TimeChip, TimeGroup>> = Object.freeze({
  MISSING_END: "FIX",
  MISSING_RECORD: "FIX",
  NOT_CLOCKED_IN: "FIX",
  UNPLANNED_WORK: "FIX",
  NEEDS_REVIEW: "FIX",
  PENDING_CORRECTION: "FIX",
  LEAVE: "AWAY",
  ABSENT: "AWAY",
  LATE: "LATE",
  VERY_LATE: "LATE",
  ON_TIME: "IN",
  WORKING: "IN",
  WORKED: "IN",
  EARLY_LEAVE: "IN",
  UPCOMING: "LATER",
  NONWORKING: "OFF",
});

/** A day can be late and left early at once; it counts in one group only. */
export function groupOf(chips: readonly TimeChip[]): TimeGroup {
  const found = new Set(chips.map((chip) => GROUP_OF_CHIP[chip]));
  return TIME_GROUPS.find((group) => found.has(group)) ?? "OFF";
}

/** What a manager looks for, in the order the problem report lists it. */
export const TIME_ISSUES = Object.freeze([
  "LATE",
  "VERY_LATE",
  "ABSENT",
  "EARLY_LEAVE",
  "LEAVE",
  "UNPAID_LEAVE",
  "MISSING_RECORD",
  "MISSING_END",
  "UNPLANNED_WORK",
  "PENDING_CORRECTION",
] as const);
export type TimeIssue = (typeof TIME_ISSUES)[number];

export interface IssueDay extends TimeStatus {
  readonly leaveMinutes: number;
  /** Absent without approved leave, and for who may not read the leave. */
  readonly leavePayPercent?: number | undefined;
}

/** Minutes a day adds to an issue, or null when the day has none of it. */
export function issueMinutes(day: IssueDay, issue: TimeIssue): number | null {
  if (issue === "UNPAID_LEAVE")
    return day.leavePayPercent === 0 ? day.leaveMinutes : null;
  if (issue === "LEAVE")
    return hasChip(day, "LEAVE") || day.leavePayPercent !== undefined
      ? day.leaveMinutes
      : null;
  if (!day.chips.includes(issue)) return null;
  return issue === "LATE" || issue === "VERY_LATE"
    ? day.lateMinutes
    : issue === "EARLY_LEAVE"
      ? day.earlyLeaveMinutes
      : 0;
}

/**
 * What somebody looks for in a month of a whole team. To fix is everything a
 * reviewer still has to settle; who is not in yet today is on Team today.
 */
export const SHEET_GROUPS = Object.freeze({
  FIX: [
    "MISSING_END",
    "MISSING_RECORD",
    "UNPLANNED_WORK",
    "PENDING_CORRECTION",
    "NEEDS_REVIEW",
  ],
  LATE: ["LATE", "VERY_LATE"],
  ABSENT: ["ABSENT"],
  LEAVE: ["LEAVE"],
} as const satisfies Readonly<Record<string, readonly TimeChip[]>>);
export type SheetGroup = keyof typeof SHEET_GROUPS;
export const SHEET_GROUP_KEYS = Object.freeze(
  Object.keys(SHEET_GROUPS) as SheetGroup[],
);

type ChipDay = Pick<TimeStatus, "chips"> & {
  /** Approved leave of the day, also when it covers only some hours. */
  readonly leaveMinutes?: number | undefined;
};

/**
 * Whether a day counts under a chip. Hours of leave leave the day its own
 * chip, on time or late for what was still to work, and count as leave too.
 */
export const hasChip = (day: ChipDay, chip: TimeChip): boolean =>
  day.chips.includes(chip) || (chip === "LEAVE" && (day.leaveMinutes ?? 0) > 0);

/** Whether a day belongs to a group; it may belong to several. */
export const inSheetGroup = (day: ChipDay, group: SheetGroup): boolean =>
  (SHEET_GROUPS[group] as readonly TimeChip[]).some((chip) =>
    hasChip(day, chip),
  );

/** Whole days of leave, and the days and minutes of leave by the hour. */
export function leaveTotals(
  days: readonly (ChipDay & { readonly leavePart: boolean })[],
) {
  const leave = days.filter((day) => hasChip(day, "LEAVE"));
  const part = leave.filter((day) => day.leavePart);
  return {
    wholeDays: leave.length - part.length,
    partDays: part.length,
    partMinutes: part.reduce((sum, day) => sum + (day.leaveMinutes ?? 0), 0),
  };
}

export interface TimeTotals {
  readonly days: number;
  readonly workedMinutes: number;
  readonly lateMinutes: number;
  readonly earlyLeaveMinutes: number;
  readonly penaltyPoints: number;
  readonly overtimeMinutes: number;
  readonly chips: Readonly<Partial<Record<TimeChip, number>>>;
}
export interface TotalledDay extends TimeStatus {
  readonly workedMinutes: number;
  readonly overtimeMinutes: number;
  readonly leaveMinutes?: number | undefined;
}

export function timeTotals(days: readonly TotalledDay[]): TimeTotals {
  const chips: Partial<Record<TimeChip, number>> = {};
  let worked = 0;
  let late = 0;
  let early = 0;
  let points = 0;
  let overtime = 0;
  for (const day of days) {
    worked += day.workedMinutes;
    late += day.lateMinutes;
    early += day.earlyLeaveMinutes;
    points += day.penaltyPoints;
    overtime += day.overtimeMinutes;
    for (const chip of TIME_CHIPS)
      if (hasChip(day, chip)) chips[chip] = (chips[chip] ?? 0) + 1;
  }
  return {
    days: days.length,
    workedMinutes: worked,
    lateMinutes: late,
    earlyLeaveMinutes: early,
    penaltyPoints: roundPoints(points),
    overtimeMinutes: overtime,
    chips,
  };
}

/** Most times first, then most minutes, then employee code. */
export const byMost = (
  a: {
    readonly times: number;
    readonly minutes: number;
    readonly code: string;
  },
  b: {
    readonly times: number;
    readonly minutes: number;
    readonly code: string;
  },
): number =>
  b.times - a.times ||
  b.minutes - a.minutes ||
  (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

/** Each issue with the people who have it, worst first. */
export function rankIssues<
  Person extends { readonly code: string; readonly days: readonly IssueDay[] },
>(people: readonly Person[]) {
  return TIME_ISSUES.map((issue) => {
    const rows = people
      .map((person) => {
        const found = person.days.flatMap(
          (day) => issueMinutes(day, issue) ?? [],
        );
        return {
          person,
          code: person.code,
          times: found.length,
          minutes: found.reduce((sum, minutes) => sum + minutes, 0),
        };
      })
      .filter((row) => row.times > 0)
      .sort(byMost);
    return {
      issue,
      people: rows.length,
      times: rows.reduce((sum, row) => sum + row.times, 0),
      minutes: rows.reduce((sum, row) => sum + row.minutes, 0),
      rows,
    };
  });
}
