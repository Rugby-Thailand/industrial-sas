/**
 * HR schedules and the planned day they produce.
 *
 * Status: one shift per employee per business date, ISO weekday working days,
 * a local start/end time, an explicit "ends next day" flag and unpaid break
 * minutes. Site holidays and unscheduled weekdays are nonworking, not absence.
 * Dated FIXED/OFF roster overrides live in `./roster`; no rotations or swaps.
 */
import { fail, ok, type Result } from "../result";
import {
  MS_PER_MINUTE,
  MINUTES_PER_DAY,
  addDays,
  compareDates,
  fromLocal,
  isoWeekday,
  parseLocalTime,
  toLocal,
  type IsoDate,
} from "./calendar";
import type { ShiftOptions } from "./shiftOptions";

/** Longest shift or attendance interval treated as plausible (16 hours). */
export const MAX_PLAUSIBLE_MINUTES = 16 * 60;
/** An open day becomes an exception this long after its planned end. */
const OPEN_DAY_GRACE_MINUTES = 4 * 60;
/** How long somebody who was called in after the shift may stay. */
const CALLED_IN_MINUTES = 8 * 60;
/**
 * Early arrivals can cross midnight into the next scheduled shift. Buses and
 * the change of clothes bring people an hour or so before it; whoever comes
 * earlier than this was called in for something else, and may well leave again
 * before the shift.
 */
export const EARLY_ARRIVAL_MINUTES = 2 * 60;

/** A schedule as callers supply it and as it is stored. */
export interface Schedule {
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  readonly workDays: number[];
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly breakMinutes: number;
}

/**
 * A schedule `validateSchedule` accepted: a frozen record whose weekday array
 * is a frozen, sorted copy, so no caller can push an invalid day into it.
 */
export interface ValidatedSchedule extends Omit<Schedule, "workDays"> {
  readonly workDays: readonly number[];
}

export type ScheduleError =
  | { readonly code: "SCHEDULE_DAYS_INVALID" }
  | { readonly code: "SCHEDULE_TIME_INVALID"; readonly field: string }
  | { readonly code: "SCHEDULE_DURATION_INVALID" }
  | { readonly code: "SCHEDULE_BREAK_INVALID" };

function shiftMinutes(schedule: Schedule | ValidatedSchedule): number | null {
  const start = parseLocalTime(schedule.startTime);
  const end = parseLocalTime(schedule.endTime);
  if (start === null || end === null) return null;
  return end + (schedule.endsNextDay ? MINUTES_PER_DAY : 0) - start;
}

/** ISO weekday (1–7); `0` is accepted as the JavaScript spelling of Sunday. */
const normalizeWeekday = (day: number): number => (day === 0 ? 7 : day);

export function validateSchedule(
  schedule: Schedule | ValidatedSchedule,
): Result<ValidatedSchedule, ScheduleError> {
  const days = Array.isArray(schedule.workDays)
    ? schedule.workDays.map(normalizeWeekday)
    : schedule.workDays;
  if (
    !Array.isArray(days) ||
    days.length > 7 ||
    new Set(days).size !== days.length ||
    days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
  )
    return fail({ code: "SCHEDULE_DAYS_INVALID" });
  if (parseLocalTime(schedule.startTime) === null)
    return fail({ code: "SCHEDULE_TIME_INVALID", field: "startTime" });
  if (parseLocalTime(schedule.endTime) === null)
    return fail({ code: "SCHEDULE_TIME_INVALID", field: "endTime" });
  const duration = shiftMinutes(schedule);
  if (duration === null || duration <= 0 || duration > MAX_PLAUSIBLE_MINUTES)
    return fail({ code: "SCHEDULE_DURATION_INVALID" });
  if (
    !Number.isInteger(schedule.breakMinutes) ||
    schedule.breakMinutes < 0 ||
    schedule.breakMinutes >= duration
  )
    return fail({ code: "SCHEDULE_BREAK_INVALID" });
  // Both the record and its weekday array are frozen: `Object.freeze` is
  // shallow, and a mutable copy would let a caller invalidate the result.
  return ok(
    Object.freeze({
      workDays: Object.freeze([...days].sort((a, b) => a - b)),
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      endsNextDay: schedule.endsNextDay,
      breakMinutes: schedule.breakMinutes,
    }),
  );
}

/** `OFF` is an explicit dated roster override (see `./roster`). */
type NonworkingReason = "HOLIDAY" | "UNSCHEDULED" | "NO_SCHEDULE" | "OFF";

/**
 * Which dated roster assignment produced a plan: its cell revision and, for
 * a shift, the definition ID/code/version snapshotted at assignment time.
 * Absent for weekly-schedule, holiday and no-schedule plans.
 */
export interface RosterProvenance {
  readonly kind: "SHIFT" | "OFF";
  readonly revision: number;
  readonly shiftId?: string;
  readonly shiftCode?: string;
  readonly shiftVersion?: number;
}

/** The plan used for one business date, captured when attendance is recorded. */
export type DayPlan =
  | {
      readonly kind: "SCHEDULED";
      readonly startAt: number;
      readonly endAt: number;
      readonly breakMinutes: number;
      readonly startTime: string;
      readonly endTime: string;
      readonly endsNextDay: boolean;
      readonly options?: ShiftOptions | undefined;
      readonly roster?: RosterProvenance;
    }
  | {
      readonly kind: "NONWORKING";
      readonly reason: NonworkingReason;
      readonly holidayName?: string;
      readonly breakMinutes: 0;
      readonly roster?: RosterProvenance;
    };

export interface EmploymentInterval {
  readonly startDate: IsoDate;
  readonly endDate?: IsoDate | undefined;
}

export interface Employment extends EmploymentInterval {
  readonly intervals?: readonly EmploymentInterval[] | undefined;
}

/** Legacy start/end ranges and explicit employment intervals share this gate. */
export const isEmployedOn = (employment: Employment, date: IsoDate): boolean =>
  compareDates(date, employment.startDate) >= 0 &&
  (employment.endDate === undefined ||
    compareDates(date, employment.endDate) <= 0) &&
  (employment.intervals === undefined ||
    employment.intervals.some(
      (interval) =>
        compareDates(date, interval.startDate) >= 0 &&
        (interval.endDate === undefined ||
          compareDates(date, interval.endDate) <= 0),
    ));

/** Any overlap with actual employment, including the outer legacy bounds. */
export function isEmployedInRange(
  employment: Employment,
  from: IsoDate,
  to: IsoDate,
): boolean {
  const start = from > employment.startDate ? from : employment.startDate;
  const end =
    employment.endDate !== undefined && employment.endDate < to
      ? employment.endDate
      : to;
  return (
    start <= end &&
    (employment.intervals === undefined ||
      employment.intervals.some(
        (interval) =>
          interval.startDate <= end &&
          (interval.endDate === undefined || interval.endDate >= start),
      ))
  );
}

export function planFor(input: {
  readonly date: IsoDate;
  readonly schedule: Schedule | ValidatedSchedule | undefined;
  readonly holidayName: string | undefined;
  readonly offsetMinutes: number;
}): DayPlan {
  const { date, schedule, holidayName, offsetMinutes } = input;
  if (holidayName !== undefined)
    return Object.freeze({
      kind: "NONWORKING",
      reason: "HOLIDAY",
      holidayName,
      breakMinutes: 0,
    });
  if (schedule === undefined)
    return Object.freeze({
      kind: "NONWORKING",
      reason: "NO_SCHEDULE",
      breakMinutes: 0,
    });
  if (!schedule.workDays.map(normalizeWeekday).includes(isoWeekday(date)))
    return Object.freeze({
      kind: "NONWORKING",
      reason: "UNSCHEDULED",
      breakMinutes: 0,
    });
  const start = parseLocalTime(schedule.startTime) ?? 0;
  const end =
    (parseLocalTime(schedule.endTime) ?? 0) +
    (schedule.endsNextDay ? MINUTES_PER_DAY : 0);
  return Object.freeze({
    kind: "SCHEDULED",
    startAt: fromLocal(date, start, offsetMinutes),
    endAt: fromLocal(date, end, offsetMinutes),
    breakMinutes: schedule.breakMinutes,
    startTime: schedule.startTime,
    endTime: schedule.endTime,
    endsNextDay: schedule.endsNextDay,
  });
}

/**
 * The business date a clock-in at `now` belongs to.
 *
 * A clock-in before yesterday's overnight shift has ended belongs to
 * yesterday when yesterday has not been clocked into yet (a late overnight
 * arrival). An eligible upcoming shift may receive an early arrival within
 * the pre-shift window. Otherwise the local calendar date applies.
 */
export function resolveClockInDate(input: {
  readonly now: number;
  readonly offsetMinutes: number;
  readonly planOf: (date: IsoDate) => DayPlan;
  readonly hasClockIn: (date: IsoDate) => boolean;
  readonly upcoming?: DayPlan | undefined;
}): IsoDate {
  const today = toLocal(input.now, input.offsetMinutes).date;
  const yesterday = addDays(today, -1);
  const previous = input.planOf(yesterday);
  if (
    previous.kind === "SCHEDULED" &&
    previous.endsNextDay &&
    input.now < previous.endAt &&
    !input.hasClockIn(yesterday)
  )
    return yesterday;
  if (
    input.upcoming?.kind === "SCHEDULED" &&
    input.upcoming.startAt > input.now &&
    input.upcoming.startAt - input.now <= EARLY_ARRIVAL_MINUTES * MS_PER_MINUTE
  )
    return addDays(today, 1);
  return today;
}

/**
 * Instants on `today` at which `resolveClockInDate` can change its answer
 * with the clock alone: the early-arrival window opening, yesterday's
 * overnight shift ending, and the upcoming shift's window and start.
 */
export function clockInDateBoundaries(
  today: IsoDate,
  offsetMinutes: number,
  previous: DayPlan,
  upcoming?: DayPlan,
): number[] {
  const at = [
    fromLocal(today, MINUTES_PER_DAY - EARLY_ARRIVAL_MINUTES, offsetMinutes),
  ];
  if (previous.kind === "SCHEDULED") at.push(previous.endAt);
  if (upcoming?.kind === "SCHEDULED")
    at.push(
      upcoming.startAt - EARLY_ARRIVAL_MINUTES * MS_PER_MINUTE,
      upcoming.startAt,
    );
  return at;
}

/**
 * The instant after which an open day without a clock-out is an exception.
 * `overtimeEndAt` is the end of the day's approved overtime: whoever may stay
 * that long must be able to clock out after it. Somebody called in once the
 * shift was over has no planned end, so that day stays open for as long as an
 * extra shift is; not longer, or a forgotten clock-out would become a night of
 * work with the next morning's tap.
 */
export function openDayDeadline(
  plan: DayPlan,
  clockInAt: number,
  overtimeEndAt: number | undefined,
): number {
  const longest = clockInAt + MAX_PLAUSIBLE_MINUTES * MS_PER_MINUTE;
  if (plan.kind !== "SCHEDULED") return longest;
  const planned =
    Math.max(plan.endAt, overtimeEndAt ?? 0) +
    OPEN_DAY_GRACE_MINUTES * MS_PER_MINUTE;
  const calledIn =
    clockInAt >= plan.endAt
      ? clockInAt + CALLED_IN_MINUTES * MS_PER_MINUTE
      : clockInAt + OPEN_DAY_GRACE_MINUTES * MS_PER_MINUTE;
  return Math.min(longest, Math.max(planned, calledIn));
}
