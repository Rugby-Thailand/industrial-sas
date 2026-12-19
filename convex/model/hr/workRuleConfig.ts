/**
 * Active work rules: what an effective-dated version holds and whether it is
 * well formed. Unlike the inert settings in `./workRules`, these classify
 * attendance and calculate overtime.
 */
import { compareDates, type IsoDate } from "./calendar";
import { validateWorkRules, type WorkRules } from "./workRules";

export interface PointRules {
  readonly late: number;
  readonly veryLate: number;
  readonly absent: number;
  readonly earlyLeave: number;
}
export interface OvertimeRates {
  readonly workday: number;
  readonly holidayWork: number;
  readonly holidayWorkUnpaidDay: number;
  readonly holidayOvertime: number;
}
export type OvertimeRuleConfig = NonNullable<WorkRules["overtime"]> & {
  rates?: OvertimeRates;
};
export interface WorkRuleConfig {
  readonly attendance: {
    readonly lateAfterMinutes: number;
    readonly veryLateAfterMinutes?: number;
    readonly absentAfterMinutes?: number;
    readonly excludeGraceMinutesFromLate?: boolean;
    readonly mobileOnly?: boolean;
    readonly repeatScanSeconds?: number;
  };
  readonly points?: PointRules;
  readonly probationDays?: number;
  readonly retirementAges?: {
    readonly male: number;
    readonly female: number;
    readonly socialSecurity: number;
  };
  readonly reminders?: {
    readonly missingClockIn?: number;
    readonly forgottenClockOut?: number;
  };
  readonly overtime?: OvertimeRuleConfig;
}

/**
 * Lowest multipliers Thai labour law allows (Labour Protection Act ss.
 * 61–63), in basis points. Holiday work adds 1× when pay already covers the
 * day and 2× when it does not.
 */
export const MINIMUM_OVERTIME_RATES: OvertimeRates = Object.freeze({
  workday: 15_000,
  holidayWork: 10_000,
  holidayWorkUnpaidDay: 20_000,
  holidayOvertime: 30_000,
});
export const MAX_RATE_BASIS_POINTS = 100_000;
export const MAX_REPEAT_SCAN_SECONDS = 3600;
const MAX_POINTS = 1000;

const whole = (value: number | undefined, low: number, high: number) =>
  value === undefined ||
  (Number.isSafeInteger(value) && value >= low && value <= high);
const point = (value: number) =>
  Number.isFinite(value) &&
  Math.abs(value) <= MAX_POINTS &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

export const roundPoints = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};

const strip = (path: string) => path.replace(/^workRules\./, "");

/** The offending field path, or null when the rules may be saved. */
export function workRuleConfigError(rules: WorkRuleConfig): string | null {
  const {
    mobileOnly: _mobile,
    repeatScanSeconds,
    ...thresholds
  } = rules.attendance;
  if (!whole(repeatScanSeconds, 0, MAX_REPEAT_SCAN_SECONDS))
    return "attendance.repeatScanSeconds";
  const {
    rates,
    automaticCalculation: _automatic,
    ...overtime
  } = rules.overtime ?? {};
  const shape = validateWorkRules({ attendance: thresholds, overtime });
  if (shape !== null) return strip(shape);
  if (rules.points !== undefined)
    for (const key of ["late", "veryLate", "absent", "earlyLeave"] as const)
      if (!point(rules.points[key])) return `points.${key}`;
  if (!whole(rules.probationDays, 1, 3650)) return "probationDays";
  if (rules.retirementAges !== undefined)
    for (const key of ["male", "female", "socialSecurity"] as const)
      if (!whole(rules.retirementAges[key], 40, 100))
        return `retirementAges.${key}`;
  for (const key of ["missingClockIn", "forgottenClockOut"] as const)
    if (!whole(rules.reminders?.[key], 0, 720)) return `reminders.${key}`;
  if (rates !== undefined)
    for (const key of Object.keys(
      MINIMUM_OVERTIME_RATES,
    ) as (keyof OvertimeRates)[])
      if (
        !whole(rates[key], MINIMUM_OVERTIME_RATES[key], MAX_RATE_BASIS_POINTS)
      )
        return `overtime.rates.${key}`;
  return null;
}

interface DatedRules {
  readonly effectiveFrom: IsoDate;
  readonly status: "ACTIVE" | "VOID";
  readonly rules: WorkRuleConfig;
}
/** The rules in force on a date, or null before the first version. */
export function rulesOn(
  versions: readonly DatedRules[],
  date: IsoDate,
): WorkRuleConfig | null {
  let found: DatedRules | null = null;
  for (const version of versions)
    if (
      version.status === "ACTIVE" &&
      compareDates(version.effectiveFrom, date) <= 0 &&
      (found === null ||
        compareDates(version.effectiveFrom, found.effectiveFrom) > 0)
    )
      found = version;
  return found?.rules ?? null;
}
