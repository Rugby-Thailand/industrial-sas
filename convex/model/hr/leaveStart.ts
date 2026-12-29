/**
 * Leave balances before anything is written down: what the leave rules, a
 * person's start date and the days HR counted make of them. The server writes
 * the same numbers to the ledger the first time somebody uses them.
 */
import { addDays, type IsoDate } from "./calendar";
import {
  accountPeriod,
  grantFor,
  type AccountType,
  type PolicyConfig,
} from "./policy";
import { isEmployedInRange, type Employment } from "./schedule";

/** Leave of which HR may say how much was used before the app counted. */
export const COUNTED_TYPES = ["ANNUAL", "SICK", "PERSONAL"] as const;
export type CountedType = (typeof COUNTED_TYPES)[number];
export const isCountedType = (type: string): type is CountedType =>
  (COUNTED_TYPES as readonly string[]).includes(type);

export interface LeaveRule {
  readonly effectiveDate: IsoDate;
  readonly config: PolicyConfig;
}
/** Days used before the app counted; a type without a number is not known. */
export interface UsedBefore {
  readonly used: Partial<Record<CountedType, number>>;
  /** Annual days somebody still had from earlier years. */
  readonly brought?: number | undefined;
}
export interface PersonDates {
  readonly hired: IsoDate;
  /** Where the years of annual leave are counted from. */
  readonly service: IsoDate;
  /** When the person really worked here; a return leaves a gap. */
  readonly work: Employment;
}
/** What a balance typed earlier passes on to the first year of the rules. */
export interface EarlierYear {
  readonly left: number;
  /** Annual days a year; the rules never give fewer. */
  readonly base: number;
}
export interface LeaveYear {
  readonly periodStart: IsoDate;
  readonly periodEnd: IsoDate;
  readonly granted: number;
  readonly baseGrant: number;
  readonly benefitSchedule?: { from: IsoDate; base: number }[];
  /** The year before is not over, so its unused days are not here yet. */
  readonly rolloverPending?: true;
  readonly used: number;
  readonly paidUsed: number;
  /** Unused annual days from the year before, part of `granted`. */
  readonly carried: number;
}

/** The leave year in which the app begins to count for this person. */
export function firstLeaveYear(
  type: AccountType,
  { hired, service }: PersonDates,
  start: IsoDate,
) {
  return accountPeriod(type, service, start > hired ? start : hired);
}

/**
 * Whether the person worked here at any time in the leave year. A year that
 * was worked in part gives all its days, as it does to everybody who starts
 * or leaves in the middle of one; a year without any work gives none.
 */
export const workedIn = (
  { work }: PersonDates,
  period: { readonly start: IsoDate; readonly end: IsoDate },
) => isEmployedInRange(work, period.start, period.end);

function grantOf(
  type: AccountType,
  dates: PersonDates,
  rules: readonly LeaveRule[],
  period: ReturnType<typeof accountPeriod>,
  least = 0,
) {
  if (!workedIn(dates, period)) return { base: 0, steps: [] };
  const floor = type === "ANNUAL" && period.eligible ? least : 0;
  const steps: { from: IsoDate; base: number }[] = [];
  for (const rule of rules) {
    if (rule.effectiveDate > period.end) break;
    const base = Math.max(floor, grantFor(type, rule.config, period.eligible));
    const last = steps.at(-1);
    // The first rule grants the whole year, also when it began inside it.
    if (last === undefined || rule.effectiveDate <= period.start)
      steps.splice(0, steps.length, { from: period.start, base });
    else if (base > last.base) steps.push({ from: rule.effectiveDate, base });
  }
  return { base: steps.at(-1)?.base ?? 0, steps };
}

/**
 * Whether days of this year may have been used before the app counted: the
 * year, and the person's work, began before the first day of the rules, and
 * the rules give days in it. A first year without annual leave has none.
 */
export function mayHaveUsedBefore(
  type: AccountType,
  dates: PersonDates,
  rules: readonly LeaveRule[],
): boolean {
  const start = rules[0]?.effectiveDate;
  if (start === undefined || !isCountedType(type)) return false;
  const first = firstLeaveYear(type, dates, start);
  return (
    first.start < start &&
    workedIn(dates, { start: first.start, end: addDays(start, -1) }) &&
    grantOf(type, dates, rules, first).base > 0
  );
}

/**
 * What HR counted, as far as it still holds. Days used before one first day
 * say nothing about another one. Days from earlier years are still there on a
 * later first day, but may be days of the leave year itself on an earlier one.
 */
export function countedFor(
  counted: (UsedBefore & { readonly before: IsoDate }) | null,
  start: IsoDate | undefined,
  dates: PersonDates,
): UsedBefore | null {
  if (counted === null || start === undefined) return null;
  if (counted.before === start) return counted;
  const yearOf = (day: IsoDate) => firstLeaveYear("ANNUAL", dates, day).start;
  return counted.brought !== undefined &&
    yearOf(start) >= yearOf(counted.before)
    ? { used: {}, brought: counted.brought }
    : null;
}

/**
 * The leave years that the ledger does not hold, from the first one of the
 * rules to the one with `date`. Annual days not used go on into the next year,
 * once the year is over. Null when the rules do not reach that date.
 */
export function leaveYears(input: {
  readonly type: AccountType;
  readonly dates: PersonDates;
  /** In order of their dates. */
  readonly rules: readonly LeaveRule[];
  readonly before: UsedBefore | null;
  readonly earlier?: EarlierYear | null;
  readonly today: IsoDate;
  readonly date: IsoDate;
}): LeaveYear[] | null {
  const { type, dates, rules, before, earlier, today, date } = input;
  const start = rules[0]?.effectiveDate;
  if (start === undefined || date < start || date < dates.hired) return null;
  const years: LeaveYear[] = [];
  let period = firstLeaveYear(type, dates, start);
  let least = earlier?.base ?? 0;
  for (;;) {
    const previous = years.at(-1);
    // A year is opened ahead only from the one people are in now.
    if (previous !== undefined && previous.periodStart > today) return null;
    const { base, steps } = grantOf(type, dates, rules, period, least);
    least = base;
    const counts =
      previous === undefined && mayHaveUsedBefore(type, dates, rules);
    const ahead =
      type === "ANNUAL" && previous !== undefined && period.start > today;
    const carried =
      type !== "ANNUAL" || ahead
        ? 0
        : previous !== undefined
          ? Math.max(0, previous.granted - previous.used)
          : dates.hired < start
            ? (before?.brought ?? earlier?.left ?? 0)
            : 0;
    const granted = base + carried;
    const said = counts && isCountedType(type) ? (before?.used[type] ?? 0) : 0;
    // The rules may have been put right downwards since HR counted.
    const used = type === "SICK" ? said : Math.min(said, granted);
    years.push({
      periodStart: period.start,
      periodEnd: period.end,
      granted,
      baseGrant: base,
      ...(steps.length > 1 ? { benefitSchedule: steps } : {}),
      ...(ahead ? { rolloverPending: true as const } : {}),
      used,
      paidUsed: Math.min(used, granted),
      carried,
    });
    if (date <= period.end) return years;
    period = accountPeriod(type, dates.service, addDays(period.end, 1));
  }
}
