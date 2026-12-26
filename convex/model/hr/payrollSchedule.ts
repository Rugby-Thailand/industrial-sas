import { addDays, inclusiveDayCount, isIsoDate, isoWeekday } from "./calendar";

export interface PayrollCalendar {
  readonly frequency: "ONCE" | "TWICE";
  /** Last day of the pay range; 31 means the calendar month end. */
  readonly cutOffDay: number;
  /** TWICE only: last day of the first half, before `cutOffDay`. */
  readonly midCutOffDay?: number | undefined;
  readonly payDate:
    | { readonly rule: "LAST_DAY" | "LAST_WORKING_DAY" }
    | {
        readonly rule: "DAY_THIS_MONTH" | "DAY_NEXT_MONTH";
        readonly day: number;
      };
}

const monthStart = (payMonth: string) => `${payMonth}-01`;
const shift = (payMonth: string, months: number) => {
  const index =
    Number(payMonth.slice(0, 4)) * 12 + Number(payMonth.slice(5)) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
};
const monthEnd = (payMonth: string) =>
  addDays(monthStart(shift(payMonth, 1)), -1);
/** The day in the month, or its last day when the month is shorter. */
const dayIn = (payMonth: string, day: number) => {
  const end = monthEnd(payMonth);
  return day >= Number(end.slice(8))
    ? end
    : `${payMonth}-${String(day).padStart(2, "0")}`;
};

const whole = (value: number, low: number, high: number) =>
  Number.isInteger(value) && value >= low && value <= high;

/** The offending field, or null. Days 29 and 30 would overlap in February. */
export function calendarError(calendar: PayrollCalendar): string | null {
  if (!whole(calendar.cutOffDay, 1, 28) && calendar.cutOffDay !== 31)
    return "cutOffDay";
  if (calendar.frequency === "TWICE") {
    if (
      calendar.midCutOffDay === undefined ||
      !whole(calendar.midCutOffDay, 1, 28) ||
      calendar.midCutOffDay === calendar.cutOffDay
    )
      return "midCutOffDay";
  } else if (calendar.midCutOffDay !== undefined) return "midCutOffDay";
  return "day" in calendar.payDate && !whole(calendar.payDate.day, 1, 31)
    ? "payDate"
    : null;
}

/** The attendance range of one pay month, or of one half of it. */
export function payRange(
  calendar: PayrollCalendar,
  payMonth: string,
  part: 1 | 2,
): { readonly from: string; readonly to: string } {
  const to = dayIn(payMonth, calendar.cutOffDay);
  const from = addDays(dayIn(shift(payMonth, -1), calendar.cutOffDay), 1);
  if (calendar.frequency === "ONCE") return { from, to };
  // The middle cut-off falls on its first occurrence inside the range.
  const mid = calendar.midCutOffDay!;
  const middle = [shift(payMonth, -1), payMonth]
    .map((month) => dayIn(month, mid))
    .find((date) => date >= from && date < to)!;
  return part === 1 ? { from, to: middle } : { from: addDays(middle, 1), to };
}

/** A range of days a monthly amount is worked out over. */
export interface PayDays {
  readonly from: string;
  readonly to: string;
  /**
   * Where a pay of the usual length would have begun, when that is another
   * day: the cut-off changed since the last pay.
   */
  readonly usualFrom?: string | undefined;
}
/** The days of one pay, and of the whole month it is a part of. */
export interface PayDates extends PayDays {
  readonly month: PayDays;
}
/** An approved pay, as the one after it needs to know it. */
export interface PayBefore extends PayDays {
  readonly payMonth: string;
  readonly part: number;
  readonly parts: number;
}

/** What comes after an approved pay, or null when a half has to follow. */
export function payAfter(
  before: PayBefore,
  frequency: PayrollCalendar["frequency"],
): { readonly payMonth: string; readonly part: 1 | 2 } | null {
  if (before.part === before.parts)
    return { payMonth: shift(before.payMonth, 1), part: 1 };
  return frequency === "TWICE" ? { payMonth: before.payMonth, part: 2 } : null;
}

const usual = (range: PayDays, usualFrom: string): PayDays =>
  usualFrom === range.from
    ? { from: range.from, to: range.to }
    : { from: range.from, to: range.to, usualFrom };

/**
 * The days of one pay. It starts the day after the approved pay just before
 * it, so a new cut-off day leaves no day out and pays none twice, and ends on
 * the cut-off day of today's settings. Null when that leaves no day at all.
 * After a month without an approved pay the settings give the whole range.
 */
export function payDates(
  calendar: PayrollCalendar,
  payMonth: string,
  part: 1 | 2,
  before: PayBefore | null,
): PayDates | null {
  const once = { ...calendar, frequency: "ONCE" } as const;
  const month = payRange(once, payMonth, 1);
  const own =
    calendar.frequency === "ONCE" ? month : payRange(calendar, payMonth, part);
  const sameMonth =
    part === 2 && before?.payMonth === payMonth && before.part === 1;
  const monthBefore =
    part === 1 &&
    before?.payMonth === shift(payMonth, -1) &&
    before.part === before.parts;
  if (before === null || !(sameMonth || monthBefore)) return { ...own, month };
  const from = addDays(before.to, 1);
  if (from > own.to) return null;
  if (monthBefore)
    return {
      ...usual({ from, to: own.to }, month.from),
      month: usual({ from, to: month.to }, month.from),
    };
  // The first half was worked out for a month that began on `began`. Whatever
  // the start of the month moved since is made up for in the second half.
  const began = before.usualFrom ?? before.from;
  const moved = inclusiveDayCount(began, month.from) - 1;
  return {
    ...usual({ from, to: own.to }, addDays(from, moved)),
    month: usual({ from: before.from, to: month.to }, month.from),
  };
}

/** The pay date. A working day is Monday to Friday; holidays are HR's call. */
export function payDateOf(calendar: PayrollCalendar, payMonth: string): string {
  const { payDate } = calendar;
  switch (payDate.rule) {
    case "LAST_DAY":
      return monthEnd(payMonth);
    case "DAY_THIS_MONTH":
      return dayIn(payMonth, payDate.day);
    case "DAY_NEXT_MONTH":
      return dayIn(shift(payMonth, 1), payDate.day);
    case "LAST_WORKING_DAY": {
      const end = monthEnd(payMonth);
      return addDays(end, -Math.max(0, isoWeekday(end) - 5));
    }
  }
}

export const validPayRange = (from: string, to: string) => {
  if (!isIsoDate(from) || !isIsoDate(to)) return false;
  const days = inclusiveDayCount(from, to);
  return days >= 1 && days <= 31;
};
