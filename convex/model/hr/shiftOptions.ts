/**
 * Optional shift behaviour beyond one fixed working block: work mode, break
 * windows, weekday/week-of-month periods and repeating patterns.
 *
 * Status: our own rules. The reference product's algorithms were not
 * observed, so: break windows are unpaid only where they overlap the time
 * actually worked; HOURS asks for a number of worked minutes inside the
 * shift's window; FREELANCE never expects attendance; week 1 of a month is
 * its days 1–7.
 */
import {
  MINUTES_PER_DAY,
  MS_PER_MINUTE,
  inclusiveDayCount,
  isoWeekday,
  parseLocalTime,
  type IsoDate,
} from "./calendar";

export type ShiftMode = "FIXED" | "HOURS" | "FREELANCE";
/** Whether time outside the shift becomes overtime without a request. */
export type ShiftOvertime = "COMPANY" | "AUTOMATIC" | "REQUEST";
export interface BreakWindow {
  readonly startTime: string;
  readonly endTime: string;
}
export interface ShiftOptions {
  readonly mode?: ShiftMode | undefined;
  /** HOURS only: worked minutes that complete the day, break excluded. */
  readonly requiredMinutes?: number | undefined;
  readonly breaks?: readonly BreakWindow[] | undefined;
  readonly overtime?: ShiftOvertime | undefined;
}
interface ShiftTimes {
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly breakMinutes: number;
}
export interface ShiftPeriod extends ShiftTimes {
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  readonly weekdays: readonly number[];
  /** Weeks of the month, 1–5; absent means every week. */
  readonly weeks?: readonly number[] | undefined;
  readonly breaks?: readonly BreakWindow[] | undefined;
}

export const MAX_SHIFT_BREAKS = 6;
export const MAX_SHIFT_PERIODS = 14;
export const MAX_PATTERN_SLOTS = 62;

/** Minutes from the shift start to a local time inside an overnight-aware shift. */
function offsetFrom(start: number, time: string): number | null {
  const minute = parseLocalTime(time);
  return minute === null
    ? null
    : (minute - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/** Total break minutes of ordered, separate windows inside the shift. */
export function breakWindowMinutes(
  shift: Omit<ShiftTimes, "breakMinutes">,
  breaks: readonly BreakWindow[],
): number | null {
  const start = parseLocalTime(shift.startTime);
  const end = parseLocalTime(shift.endTime);
  if (start === null || end === null || breaks.length > MAX_SHIFT_BREAKS)
    return null;
  const length = end + (shift.endsNextDay ? MINUTES_PER_DAY : 0) - start;
  let previous = 0;
  let total = 0;
  for (const window of breaks) {
    const from = offsetFrom(start, window.startTime);
    const to = offsetFrom(start, window.endTime);
    if (from === null || to === null) return null;
    if (from < previous || to <= from || to > length) return null;
    previous = to;
    total += to - from;
  }
  return total;
}

type OptionsError =
  | { readonly code: "SHIFT_BREAKS_INVALID"; readonly field: "breaks" }
  | { readonly code: "SHIFT_HOURS_INVALID"; readonly field: "requiredMinutes" }
  | { readonly code: "SHIFT_PERIODS_INVALID"; readonly field: "periods" };

const breaksMatch = (
  times: ShiftTimes,
  breaks: readonly BreakWindow[] | undefined,
) =>
  breaks === undefined ||
  (breaks.length > 0 &&
    breakWindowMinutes(times, breaks) === times.breakMinutes);

const wholeBetween = (values: readonly number[], low: number, high: number) =>
  new Set(values).size === values.length &&
  values.every(
    (value) => Number.isInteger(value) && value >= low && value <= high,
  );

const periodsMeet = (a: ShiftPeriod, b: ShiftPeriod) =>
  a.weekdays.some((day) => b.weekdays.includes(day)) &&
  (a.weeks === undefined ||
    b.weeks === undefined ||
    a.weeks.some((week) => b.weeks!.includes(week)));

/**
 * Check optional settings of an already valid shift. `validTimes` is the
 * caller's check for a period's own times (the fixed-shift rules).
 */
export function shiftOptionsError(
  times: ShiftTimes,
  options: ShiftOptions | undefined,
  periods: readonly ShiftPeriod[] | undefined,
  validTimes: (times: ShiftTimes) => boolean,
): OptionsError | null {
  if (!breaksMatch(times, options?.breaks))
    return { code: "SHIFT_BREAKS_INVALID", field: "breaks" };
  const start = parseLocalTime(times.startTime) ?? 0;
  const length =
    (parseLocalTime(times.endTime) ?? 0) +
    (times.endsNextDay ? MINUTES_PER_DAY : 0) -
    start;
  const required = options?.requiredMinutes;
  if (
    options?.mode === "HOURS"
      ? required === undefined ||
        !Number.isInteger(required) ||
        required < 1 ||
        required > length - times.breakMinutes
      : required !== undefined
  )
    return { code: "SHIFT_HOURS_INVALID", field: "requiredMinutes" };
  const invalid = { code: "SHIFT_PERIODS_INVALID", field: "periods" } as const;
  if (periods === undefined) return null;
  if (periods.length < 1 || periods.length > MAX_SHIFT_PERIODS) return invalid;
  for (const [index, period] of periods.entries()) {
    if (
      period.weekdays.length < 1 ||
      !wholeBetween(period.weekdays, 1, 7) ||
      (period.weeks !== undefined &&
        (period.weeks.length < 1 || !wholeBetween(period.weeks, 1, 5))) ||
      !validTimes(period) ||
      !breaksMatch(period, period.breaks) ||
      // One date never has two periods.
      periods.slice(0, index).some((other) => periodsMeet(other, period))
    )
      return invalid;
  }
  return null;
}

export const weekOfMonth = (date: IsoDate): number =>
  Math.ceil(Number(date.slice(8)) / 7);

/** The period naming this date, or null when the shift does not run on it. */
export function periodOn(
  periods: readonly ShiftPeriod[],
  date: IsoDate,
): ShiftPeriod | null {
  const weekday = isoWeekday(date);
  const week = weekOfMonth(date);
  return (
    periods.find(
      (period) =>
        period.weekdays.includes(weekday) &&
        (period.weeks === undefined || period.weeks.includes(week)),
    ) ?? null
  );
}

/** Position of a date in a repeating cycle that starts at `anchor`. */
export function patternIndex(
  length: number,
  anchor: IsoDate,
  date: IsoDate,
  shiftBy = 0,
): number {
  const days = inclusiveDayCount(anchor, date) - 1 + shiftBy;
  return ((days % length) + length) % length;
}

interface PlanWithBreaks {
  readonly kind: "SCHEDULED" | "NONWORKING";
  readonly breakMinutes: number;
  readonly startAt?: number;
  readonly startTime?: string;
  readonly options?: ShiftOptions | undefined;
}

/**
 * Unpaid break minutes inside an interval. Without windows the whole break
 * is taken, as before windows existed.
 */
export function breakMinutesWithin(
  plan: PlanWithBreaks,
  startAt: number,
  endAt: number,
): number {
  const breaks = plan.options?.breaks;
  const shiftStart = parseLocalTime(plan.startTime);
  if (breaks === undefined || plan.startAt === undefined || shiftStart === null)
    return plan.breakMinutes;
  let total = 0;
  for (const window of breaks) {
    const from =
      plan.startAt +
      (offsetFrom(shiftStart, window.startTime) ?? 0) * MS_PER_MINUTE;
    const to =
      plan.startAt +
      (offsetFrom(shiftStart, window.endTime) ?? 0) * MS_PER_MINUTE;
    total += Math.max(0, Math.min(endAt, to) - Math.max(startAt, from));
  }
  return Math.floor(total / MS_PER_MINUTE);
}
