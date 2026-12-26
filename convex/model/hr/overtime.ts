/**
 * Overtime of one employee date, from approved times and actual attendance.
 *
 * Only time that was both allowed (an approved request, or automatic
 * calculation) and really worked outside the planned shift is payable.
 * Minimum, then daily maximum, then rounding down apply to overtime only;
 * holiday work inside normal hours is wages, so it is never rounded away.
 */
import { fail, ok, type Result } from "../result";
import {
  MINUTES_PER_DAY,
  MS_PER_MINUTE,
  addDays,
  fromLocal,
  inclusiveDayCount,
  isoWeekday,
  parseLocalTime,
  type IsoDate,
} from "./calendar";
import { MAX_PLAUSIBLE_MINUTES, type DayPlan } from "./schedule";
import {
  MINIMUM_OVERTIME_RATES,
  type OvertimeRuleConfig,
} from "./workRuleConfig";

export interface TimeSpan {
  readonly startAt: number;
  readonly endAt: number;
}
export interface OvertimeInterval {
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  /** Only with `endsNextDay`: both lie after the midnight of a night shift. */
  readonly startsNextDay?: boolean;
}
export type RateClass = "WORKDAY_OT" | "HOLIDAY_WORK" | "HOLIDAY_OT";
export type PayType = "MONTHLY" | "DAILY";

export const MAX_OVERTIME_INTERVALS = 8;
/** Overtime and holiday work allowed in one week by Thai regulation. */
export const WEEKLY_OVERTIME_LIMIT_MINUTES = 36 * 60;
/** Normal hours of a working day, and work without a break before one is due. */
const NORMAL_DAY_MINUTES = 8 * 60;
const BREAK_DUE_MINUTES = 5 * 60;

const spanMinutes = (spans: readonly TimeSpan[]) =>
  Math.floor(
    spans.reduce((total, span) => total + span.endAt - span.startAt, 0) /
      MS_PER_MINUTE,
  );

/** Ordered, separate intervals of one date, with their instants. */
export function resolveIntervals(
  date: IsoDate,
  intervals: readonly OvertimeInterval[],
  offsetMinutes: number,
): Result<
  {
    readonly intervals: readonly OvertimeInterval[];
    readonly spans: readonly TimeSpan[];
  },
  { readonly code: "OT_INTERVALS_INVALID" | "OT_INTERVALS_OVERLAP" }
> {
  if (intervals.length < 1 || intervals.length > MAX_OVERTIME_INTERVALS)
    return fail({ code: "OT_INTERVALS_INVALID" });
  const rows = [];
  for (const interval of intervals) {
    const startOfDay = parseLocalTime(interval.startTime);
    const endOfDay = parseLocalTime(interval.endTime);
    if (startOfDay === null || endOfDay === null)
      return fail({ code: "OT_INTERVALS_INVALID" });
    const startsNextDay = interval.startsNextDay === true;
    const start = startOfDay + (startsNextDay ? MINUTES_PER_DAY : 0);
    const end = endOfDay + (interval.endsNextDay ? MINUTES_PER_DAY : 0);
    if (end <= start || end - start > MAX_PLAUSIBLE_MINUTES)
      return fail({ code: "OT_INTERVALS_INVALID" });
    rows.push({
      interval: {
        startTime: interval.startTime,
        endTime: interval.endTime,
        endsNextDay: interval.endsNextDay,
        ...(startsNextDay ? { startsNextDay } : {}),
      },
      span: {
        startAt: fromLocal(date, start, offsetMinutes),
        endAt: fromLocal(date, end, offsetMinutes),
      },
    });
  }
  rows.sort((a, b) => a.span.startAt - b.span.startAt);
  for (let index = 1; index < rows.length; index += 1)
    if (rows[index]!.span.startAt < rows[index - 1]!.span.endAt)
      return fail({ code: "OT_INTERVALS_OVERLAP" });
  return ok({
    intervals: rows.map((row) => row.interval),
    spans: rows.map((row) => row.span),
  });
}

export const spansOverlap = (a: TimeSpan, b: TimeSpan) =>
  a.startAt < b.endAt && b.startAt < a.endAt;

function intersect(
  spans: readonly TimeSpan[],
  other: TimeSpan | undefined,
): readonly TimeSpan[] {
  if (other === undefined) return [];
  return spans.flatMap((span) => {
    const startAt = Math.max(span.startAt, other.startAt);
    const endAt = Math.min(span.endAt, other.endAt);
    return endAt > startAt ? [{ startAt, endAt }] : [];
  });
}

function subtract(
  spans: readonly TimeSpan[],
  removed: TimeSpan | undefined,
): readonly TimeSpan[] {
  if (removed === undefined) return spans;
  return spans.flatMap((span) => {
    if (!spansOverlap(span, removed)) return [span];
    return [
      { startAt: span.startAt, endAt: Math.min(span.endAt, removed.startAt) },
      { startAt: Math.max(span.startAt, removed.endAt), endAt: span.endAt },
    ].filter((part) => part.endAt > part.startAt);
  });
}

/** Longest stretch worked without a gap, in minutes. */
function longestRun(spans: readonly TimeSpan[]): number {
  let longest = 0;
  let run: TimeSpan | undefined;
  for (const span of [...spans].sort((a, b) => a.startAt - b.startAt)) {
    run =
      run !== undefined && span.startAt <= run.endAt
        ? { startAt: run.startAt, endAt: Math.max(run.endAt, span.endAt) }
        : span;
    longest = Math.max(longest, run.endAt - run.startAt);
  }
  return Math.floor(longest / MS_PER_MINUTE);
}

/** The time the plan already asks for; overtime is what lies outside it. */
export function plannedSpan(
  plan: DayPlan,
  actual: TimeSpan | undefined,
): TimeSpan | undefined {
  if (plan.kind !== "SCHEDULED") return undefined;
  if (plan.options?.mode === "HOURS" && actual !== undefined)
    return {
      startAt: actual.startAt,
      endAt:
        actual.startAt +
        ((plan.options.requiredMinutes ?? 0) + plan.breakMinutes) *
          MS_PER_MINUTE,
    };
  return { startAt: plan.startAt, endAt: plan.endAt };
}

/** Minutes that count after the minimum, the daily maximum and rounding. */
function countedMinutes(
  raw: number,
  most: number,
  rules: OvertimeRuleConfig | undefined,
): number {
  if (raw < Math.max(1, rules?.minimumMinutes ?? 0)) return 0;
  const step = rules?.rounding?.intervalMinutes ?? 1;
  return Math.floor(Math.min(raw, most) / step) * step;
}

/**
 * Why a request can never pay a minute, whatever is worked. A day has one
 * clock-in and one clock-out at most 16 hours apart, so times further from
 * the shift belong to the shift of another date.
 */
export function unpayable(
  plan: DayPlan,
  spans: readonly TimeSpan[],
  rules: OvertimeRuleConfig | undefined,
): "OT_AWAY_FROM_SHIFT" | "OT_TOO_SHORT" | null {
  // Work on a day off pays from its first minute.
  if (plan.kind !== "SCHEDULED") return null;
  const longest = MAX_PLAUSIBLE_MINUTES * MS_PER_MINUTE;
  if (
    plan.options?.mode !== "HOURS" &&
    spans.some(
      (span) =>
        span.startAt - plan.startAt >= longest ||
        plan.endAt - span.endAt >= longest,
    )
  )
    return "OT_AWAY_FROM_SHIFT";
  const most = rules?.maximumOutsideShiftMinutes ?? Number.MAX_SAFE_INTEGER;
  return countedMinutes(spanMinutes(spans), most, rules) === 0
    ? "OT_TOO_SHORT"
    : null;
}

export interface DerivedOvertime {
  readonly requestId?: string;
  readonly source: "REQUEST" | "AUTOMATIC";
  readonly rateClass: RateClass;
  readonly multiplierBasisPoints: number;
  /** Day-off work: the rate a daily wage needs and the one a salary needs. */
  readonly unpaidDayMultiplierBasisPoints?: number;
  readonly paidDayMultiplierBasisPoints?: number;
  readonly requestedMinutes: number;
  readonly actualMinutes: number;
  readonly payableMinutes: number;
}

export function deriveOvertime(input: {
  readonly plan: DayPlan;
  readonly actual: TimeSpan | undefined;
  readonly requests: readonly {
    readonly id: string;
    readonly spans: readonly TimeSpan[];
  }[];
  readonly automatic: boolean;
  readonly rules: OvertimeRuleConfig | undefined;
  /** Higher agreed rates of the holiday itself. */
  readonly holidayRates?:
    | {
        readonly workBasisPoints?: number | undefined;
        readonly overtimeBasisPoints?: number | undefined;
      }
    | undefined;
  /** Net minutes of the employee's normal day and its break. */
  readonly normalDay?: {
    readonly minutes: number;
    readonly breakMinutes: number;
  };
  readonly payType: PayType | null;
}): readonly DerivedOvertime[] {
  const { plan, actual, rules } = input;
  if (
    plan.kind === "SCHEDULED"
      ? plan.options?.mode === "FREELANCE"
      : plan.reason === "NO_SCHEDULE"
  )
    return [];
  const planned = plannedSpan(plan, actual);
  const groups: {
    id?: string;
    spans: readonly TimeSpan[];
  }[] = [...input.requests]
    .sort((a, b) => (a.spans[0]?.startAt ?? 0) - (b.spans[0]?.startAt ?? 0))
    .map((request) => ({ id: request.id, spans: request.spans }));
  if (input.automatic && actual !== undefined) {
    let spans: readonly TimeSpan[] = [actual];
    if (planned !== undefined) {
      // Early arrival counts only when the rules name a pre-shift gap.
      const before = rules?.beforeShiftStartMinutes;
      const opensAt =
        before === undefined
          ? Number.MIN_SAFE_INTEGER
          : planned.startAt - before * MS_PER_MINUTE;
      spans = subtract(spans, {
        startAt: opensAt,
        endAt:
          planned.endAt + (rules?.afterShiftEndMinutes ?? 0) * MS_PER_MINUTE,
      });
    }
    for (const request of input.requests)
      for (const span of request.spans) spans = subtract(spans, span);
    if (spans.length > 0) groups.push({ spans });
  }

  const rates = { ...MINIMUM_OVERTIME_RATES, ...rules?.rates };
  const publicHoliday = plan.kind !== "SCHEDULED" && plan.reason === "HOLIDAY";
  const agreed = publicHoliday ? input.holidayRates : undefined;
  const work = Math.max(rates.holidayWork, agreed?.workBasisPoints ?? 0);
  const unpaidDayWork = Math.max(
    rates.holidayWorkUnpaidDay,
    agreed?.workBasisPoints ?? 0,
  );
  // Public holidays are paid days for everyone; a weekly day off is paid
  // only in a monthly salary.
  const dayIsPaid = publicHoliday || input.payType === "MONTHLY";
  const multiplier = {
    WORKDAY_OT: rates.workday,
    HOLIDAY_WORK:
      dayIsPaid || input.payType === null || work >= unpaidDayWork
        ? work
        : unpaidDayWork,
    HOLIDAY_OT: Math.max(
      rates.holidayOvertime,
      agreed?.overtimeBasisPoints ?? 0,
    ),
  };
  const normal = Math.min(
    NORMAL_DAY_MINUTES,
    input.normalDay?.minutes ?? NORMAL_DAY_MINUTES,
  );
  let normalLeft = { requested: normal, actual: normal };
  let breakLeft = input.normalDay?.breakMinutes ?? 60;
  let capLeft = rules?.maximumOutsideShiftMinutes ?? Number.MAX_SAFE_INTEGER;

  const payable = (raw: number) => {
    const value = countedMinutes(raw, capLeft, rules);
    capLeft -= value;
    return value;
  };
  const entries: DerivedOvertime[] = [];
  for (const group of groups) {
    const outside = subtract(group.spans, planned);
    const worked = intersect(outside, actual);
    const requested = group.id === undefined ? 0 : spanMinutes(outside);
    let minutes = spanMinutes(worked);
    const origin =
      group.id === undefined
        ? { source: "AUTOMATIC" as const }
        : { source: "REQUEST" as const, requestId: group.id };
    if (plan.kind === "SCHEDULED") {
      entries.push({
        ...origin,
        rateClass: "WORKDAY_OT",
        multiplierBasisPoints: multiplier.WORKDAY_OT,
        requestedMinutes: requested,
        actualMinutes: minutes,
        payableMinutes: payable(minutes),
      });
      continue;
    }
    if (breakLeft > 0 && longestRun(worked) > BREAK_DUE_MINUTES) {
      minutes = Math.max(0, minutes - breakLeft);
      breakLeft = 0;
    }
    const inNormal = {
      requested: Math.min(requested, normalLeft.requested),
      actual: Math.min(minutes, normalLeft.actual),
    };
    normalLeft = {
      requested: normalLeft.requested - inNormal.requested,
      actual: normalLeft.actual - inNormal.actual,
    };
    entries.push({
      ...origin,
      rateClass: "HOLIDAY_WORK",
      multiplierBasisPoints: multiplier.HOLIDAY_WORK,
      // The pay type may change later with a back-dated salary, so a weekly
      // day off keeps both rates and payroll chooses by the salary in force.
      ...(!publicHoliday && unpaidDayWork > work
        ? {
            unpaidDayMultiplierBasisPoints: unpaidDayWork,
            paidDayMultiplierBasisPoints: work,
          }
        : {}),
      requestedMinutes: inNormal.requested,
      actualMinutes: inNormal.actual,
      payableMinutes: inNormal.actual,
    });
    const extra = minutes - inNormal.actual;
    const extraRequested = requested - inNormal.requested;
    if (extra > 0 || extraRequested > 0)
      entries.push({
        ...origin,
        rateClass: "HOLIDAY_OT",
        multiplierBasisPoints: multiplier.HOLIDAY_OT,
        requestedMinutes: extraRequested,
        actualMinutes: extra,
        payableMinutes: payable(extra),
      });
  }
  return entries;
}

/** Why the rules keep an employee from overtime on a date, or null. */
export function overtimeIneligible(
  eligibility: OvertimeRuleConfig["eligibility"],
  employee: {
    readonly hiredOn: IsoDate;
    readonly probationEndsOn?: IsoDate | undefined;
    readonly groupKeys: readonly string[];
  },
  date: IsoDate,
): "OT_PROBATION" | "OT_TENURE" | "OT_GROUP_EXCLUDED" | null {
  if (
    eligibility?.excludedGroupKeys?.some((key) =>
      employee.groupKeys.includes(key),
    )
  )
    return "OT_GROUP_EXCLUDED";
  if (
    eligibility?.requirePassedProbation &&
    employee.probationEndsOn !== undefined &&
    date <= employee.probationEndsOn
  )
    return "OT_PROBATION";
  // Completed days before the date: hired yesterday is one day.
  if (
    eligibility?.minimumTenureDays !== undefined &&
    inclusiveDayCount(employee.hiredOn, date) - 1 <
      eligibility.minimumTenureDays
  )
    return "OT_TENURE";
  return null;
}

/** Monday to Sunday around a date. */
export function weekOf(date: IsoDate): {
  readonly from: IsoDate;
  readonly to: IsoDate;
} {
  const from = addDays(date, 1 - isoWeekday(date));
  return { from, to: addDays(from, 6) };
}
