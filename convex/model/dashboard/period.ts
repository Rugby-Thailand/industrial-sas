/**
 * Inventory dashboard periods: a calendar month, a cut-off cycle (วันตัดรอบ)
 * or a custom range, resolved against the warehouse's cut-off day and the
 * organisation's business date. Shared by the dashboard queries and the
 * page's period stepper.
 *
 * A cycle is named by the month it ends in and includes its cut-off day: with
 * cut-off 25, the December cycle runs from 26 November through 25 December.
 * A month without the cut-off day ends its cycle on its last day.
 */
import { fail, ok, type Result } from "../result";
import {
  addDays,
  dayNumber,
  inclusiveDayCount,
  isIsoDate,
  type IsoDate,
} from "../hr/calendar";

/** The longest range any dashboard read accepts. */
export const MAX_PERIOD_DAYS = 366;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export type DashboardPeriod =
  | { readonly mode: "month"; readonly year: number; readonly month: number }
  | { readonly mode: "cycle"; readonly year: number; readonly month: number }
  | { readonly mode: "custom"; readonly from: IsoDate; readonly to: IsoDate };
export type DashboardPeriodMode = DashboardPeriod["mode"];

export interface DateRange {
  readonly from: IsoDate;
  readonly to: IsoDate;
}

export interface ResolvedPeriod extends DateRange {
  /** The period runs past today, so `to` is today. */
  readonly ongoing: boolean;
  readonly days: number;
  /** The period before, cut to as many days, for comparisons. */
  readonly prev: DateRange;
}

export type PeriodProblem =
  "PERIOD_INVALID" | "PERIOD_IN_FUTURE" | "RANGE_TOO_LARGE";

const pad = (value: number) => String(value).padStart(2, "0");
const lastDayOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();
const validMonth = (year: number, month: number) =>
  Number.isSafeInteger(year) &&
  Number.isSafeInteger(month) &&
  year >= MIN_YEAR &&
  year <= MAX_YEAR &&
  month >= 1 &&
  month <= 12;
/**
 * A date the dashboard reads: an ISO date in 2000–2100, so every date derived
 * from it (comparison periods, aging cut-offs) stays inside the calendar.
 */
export const isDashboardDate = (date: string): date is IsoDate => {
  if (!isIsoDate(date)) return false;
  const year = Number(date.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
};
export const isCutoffDay = (day: number) =>
  Number.isSafeInteger(day) && day >= 1 && day <= 31;

function shiftMonth(year: number, month: number, delta: number) {
  const index = year * 12 + month - 1 + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The last day of the cycle that ends in this month. */
export function cycleEnd(year: number, month: number, cutoffDay: number) {
  const day = Math.min(cutoffDay, lastDayOfMonth(year, month));
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** The period's own first and last day, before today cuts it short. */
export function periodBounds(
  period: DashboardPeriod,
  cutoffDay: number,
): DateRange | null {
  if (period.mode === "custom") {
    const { from, to } = period;
    return isDashboardDate(from) && isDashboardDate(to) && from <= to
      ? { from, to }
      : null;
  }
  const { year, month } = period;
  if (!validMonth(year, month)) return null;
  if (period.mode === "month")
    return {
      from: `${year}-${pad(month)}-01`,
      to: `${year}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`,
    };
  if (!isCutoffDay(cutoffDay)) return null;
  const before = shiftMonth(year, month, -1);
  return {
    from: addDays(cycleEnd(before.year, before.month, cutoffDay), 1),
    to: cycleEnd(year, month, cutoffDay),
  };
}

/** The next (`1`) or previous (`-1`) period; a custom range moves by its length. */
export function stepPeriod(
  period: DashboardPeriod,
  direction: 1 | -1,
): DashboardPeriod {
  if (period.mode !== "custom")
    return { ...period, ...shiftMonth(period.year, period.month, direction) };
  const length = inclusiveDayCount(period.from, period.to);
  if (length < 1) return period;
  return {
    mode: "custom",
    from: addDays(period.from, direction * length),
    to: addDays(period.to, direction * length),
  };
}

/** The month or cycle that holds `today`. */
export function periodContaining(
  mode: "month" | "cycle",
  today: IsoDate,
  cutoffDay: number,
): DashboardPeriod {
  const [year, month] = today.split("-").map(Number) as [number, number];
  if (mode === "month" || today <= cycleEnd(year, month, cutoffDay))
    return { mode, year, month };
  return { mode, ...shiftMonth(year, month, 1) };
}

/**
 * The dates a dashboard read covers. An ongoing period ends today, and its
 * comparison period is cut to the same number of days ("to date").
 */
export function resolvePeriod(
  period: DashboardPeriod,
  cutoffDay: number,
  today: IsoDate,
): Result<ResolvedPeriod, PeriodProblem> {
  const bounds = periodBounds(period, cutoffDay);
  if (bounds === null || !isDashboardDate(today)) return fail("PERIOD_INVALID");
  if (inclusiveDayCount(bounds.from, bounds.to) > MAX_PERIOD_DAYS)
    return fail("RANGE_TOO_LARGE");
  if (bounds.from > today) return fail("PERIOD_IN_FUTURE");
  const ongoing = bounds.to >= today;
  const to = ongoing ? today : bounds.to;
  const days = inclusiveDayCount(bounds.from, to);
  // A period at the start of year 2000 has no valid period before it.
  const before = periodBounds(stepPeriod(period, -1), cutoffDay) ?? {
    from: addDays(bounds.from, -days),
    to: addDays(bounds.from, -1),
  };
  const lastComparable = addDays(before.from, days - 1);
  return ok({
    from: bounds.from,
    to,
    ongoing,
    days,
    prev: {
      from: before.from,
      to: before.to < lastComparable ? before.to : lastComparable,
    },
  });
}

/** Whether the next period has started yet. */
export function canStepForward(
  period: DashboardPeriod,
  cutoffDay: number,
  today: IsoDate,
): boolean {
  const next = periodBounds(stepPeriod(period, 1), cutoffDay);
  return next !== null && dayNumber(today) !== null && next.from <= today;
}
