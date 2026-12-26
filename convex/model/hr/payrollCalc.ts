/**
 * One employee's pay for one run. Pure: every figure (salary, frozen days,
 * approved overtime, items, year-to-date totals) arrives as an argument and
 * every result line says how it was reached. Amounts are integer satang;
 * each line rounds half up once.
 *
 * Lateness never reduces pay. It can only cost a perfect-attendance item.
 */
import { datesInRange, inclusiveDayCount } from "./calendar";
import { mulDiv, percentOf, sumSatang } from "./money";
import type { PayDays } from "./payrollSchedule";
import { ssoContribution, ssoRuleFor, withholding } from "./payrollStatutory";

interface PaySalary {
  readonly effectiveDate: string;
  readonly payType: "MONTHLY" | "DAILY";
  readonly amountSatang: number;
}
export interface PayDay {
  readonly date: string;
  /** A planned working day (not a holiday or day off). */
  readonly scheduled: boolean;
  readonly holiday: boolean;
  readonly disposition: "WORKED" | "ABSENT" | "LEAVE" | "NONWORKING";
  readonly plannedMinutes: number;
  /** Leave on the day; whole-day leave covers every planned minute. */
  readonly leaveMinutes: number;
  /** 0 to 100, to two decimals: a paid allowance may end within a day. */
  readonly leavePayPercent: number;
  /** Null when the period closed before daily results existed. */
  readonly late: boolean | null;
}
interface PayOvertime {
  readonly id: string;
  readonly date: string;
  readonly rateClass: string;
  readonly multiplierBasisPoints: number;
  readonly minutes: number;
}
export interface PayItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly direction: "EARNING" | "DEDUCTION";
  readonly amountSatang: number;
  readonly recurring: boolean;
  readonly taxable: boolean;
  readonly ssoWage: boolean;
  readonly perfectAttendance: boolean;
  /** Paid whole to anyone employed on any day; otherwise by employed days. */
  readonly fullMonth?: boolean | undefined;
}
interface PayAdjustment {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly direction: "EARNING" | "DEDUCTION";
  readonly amountSatang: number;
  readonly taxable: boolean;
  readonly ssoWage: boolean;
}
interface PayTotalsToDate {
  readonly income: number;
  readonly tax: number;
  readonly sso: number;
  readonly pvd: number;
}
/** Days of an earlier pay that nobody paid, taken into this one. */
export interface PayEarlier extends PayDays {
  readonly parts: number;
  /** Which of the days of that pay this one takes. */
  readonly dates: readonly string[];
}
/** The monthly amounts of one pay month, and the days that earn them. */
export interface PayMonthItems {
  readonly month: PayDays;
  readonly items: readonly PayItem[];
  readonly dates: readonly string[];
}
export interface PayInput {
  readonly kind: "REGULAR" | "SUPPLEMENTARY";
  readonly payMonth: string;
  readonly payDate: string;
  readonly from: string;
  readonly to: string;
  /** See `PayDays`: another day than `from` after a change of cut-off. */
  readonly usualFrom?: string | undefined;
  readonly part: number;
  readonly parts: number;
  readonly monthDays: number;
  readonly hoursPerDay: number;
  /** Salary changes in effective-date order. */
  readonly salaries: readonly PaySalary[];
  readonly employedOn: (date: string) => boolean;
  readonly days: ReadonlyMap<string, PayDay>;
  readonly overtime: readonly PayOvertime[];
  readonly items: readonly PayItem[];
  readonly adjustments: readonly PayAdjustment[];
  /**
   * A final pay only: repayments of later months, brought forward while the
   * Section 76 share of the pay allows.
   */
  readonly laterDeductions?: readonly PayAdjustment[] | undefined;
  /** The whole pay month; items prorate over it. Absent: this pay is all of it. */
  readonly month?: PayDays | undefined;
  /** Days of the month that earn its items. Absent: every employed day. */
  readonly itemDates?: readonly string[] | undefined;
  /** Employment ends in this pay, so it is the last one of its month too. */
  readonly leaves?: boolean | undefined;
  /** Days of earlier pays, oldest first, that this pay takes along. */
  readonly earlier?: readonly PayEarlier[] | undefined;
  /** Items of earlier months that nobody paid. */
  readonly earlierItems?: readonly PayMonthItems[] | undefined;
  readonly tax:
    | { readonly mode: "AUTOMATIC"; readonly allowances: number }
    | {
        readonly mode: "FIXED";
        readonly amountSatang: number;
        /** What an earlier pay of this month already took of it. */
        readonly taken?: number | undefined;
      }
    | { readonly mode: "NONE" };
  readonly ssoMember: boolean;
  /** Wage and contribution already used in this wage month. */
  readonly ssoMonth: { readonly wage: number; readonly contribution: number };
  /** Null when the employee is never a fund member in the range. */
  readonly pvd: {
    readonly employeeBasisPoints: number;
    readonly employerBasisPoints: number;
    /** First and last day of membership, inclusive; absent is open. */
    readonly joinDate?: string | undefined;
    readonly leaveDate?: string | undefined;
  } | null;
  readonly yearToDate: PayTotalsToDate;
}

type PayLineCategory =
  | "SALARY"
  | "OVERTIME"
  | "ITEM"
  | "ADJUSTMENT"
  | "UNPAID"
  | "SSO"
  | "TAX"
  | "PVD";
interface PayLine {
  readonly category: PayLineCategory;
  readonly code: string;
  readonly label: string;
  readonly direction: "EARNING" | "DEDUCTION";
  readonly amountSatang: number;
  readonly note: string;
  /** How much of it: the overtime worked, or the days a wage counts. */
  readonly minutes?: number;
  readonly days?: number;
  readonly sourceId?: string;
}
export type PayIssue =
  | "SALARY_MISSING"
  | "ATTENDANCE_NOT_CLOSED"
  | "ATTENDANCE_RESULT_MISSING"
  | "STATUTORY_RATE_MISSING"
  | "NET_NEGATIVE";
interface PayResult {
  readonly lines: readonly PayLine[];
  readonly issues: readonly PayIssue[];
  readonly earnings: number;
  readonly deductions: number;
  readonly net: number;
  readonly taxableIncome: number;
  readonly tax: number;
  readonly ssoWage: number;
  readonly ssoEmployee: number;
  readonly ssoEmployer: number;
  readonly pvdEmployee: number;
  readonly pvdEmployer: number;
  /** The one-offs this pay takes; the others wait for a later pay. */
  readonly takenAdjustmentIds: readonly string[];
  /** Deductions due that the pay could not cover. */
  readonly unrecovered: number;
}

/** Section 76: deductions other than tax and Social Security, as a share. */
const S76_DIVISOR = 5;

export const salaryOn = (salaries: readonly PaySalary[], date: string) =>
  salaries.filter((salary) => salary.effectiveDate <= date).at(-1);

const baht = (satang: number) =>
  (satang / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

interface Segment {
  readonly salary: PaySalary;
  readonly dates: string[];
}

/** Consecutive employed dates on the same salary, and gaps without one. */
function segmentsOf(input: PayInput, dates: readonly string[]) {
  const segments = new Map<PaySalary, Segment>();
  let missing = false;
  for (const date of dates) {
    if (!input.employedOn(date)) continue;
    const salary = salaryOn(input.salaries, date);
    if (salary === undefined) {
      missing = true;
      continue;
    }
    const segment = segments.get(salary) ?? { salary, dates: [] };
    segment.dates.push(date);
    segments.set(salary, segment);
  }
  return { segments: [...segments.values()], missing };
}

/**
 * What these days earn of a monthly amount. Days before the usual start are
 * days a new cut-off added: each is one of the company's days in a month. A
 * pay that lost days to a new cut-off earns its days out of the usual ones.
 */
function monthlyShare(range: PayDays, dates: readonly string[]) {
  const start = range.usualFrom ?? range.from;
  const added = dates.filter((date) => date < start).length;
  return {
    days: dates.length - added,
    of: inclusiveDayCount(start, range.to),
    added,
  };
}
const ofMonth = (
  amount: number,
  { days, of }: ReturnType<typeof monthlyShare>,
  parts = 1,
) =>
  days === of ? mulDiv(amount, 1, parts) : mulDiv(amount, days, of * parts);

/** One whole day, fine enough that a minute of leave keeps its exact value. */
const DAY = 100_000_000;
const dayText = (share: number) => String(Math.round(share / 10_000) / 10_000);

/** The unpaid part of a planned day, in `DAY` units. */
function unpaidShare(day: PayDay): number {
  if (!day.scheduled) return 0;
  if (day.disposition === "ABSENT") return DAY;
  if (day.leaveMinutes <= 0 || day.plannedMinutes <= 0) return 0;
  return mulDiv(
    Math.min(day.leaveMinutes, day.plannedMinutes) *
      Math.round((100 - day.leavePayPercent) * 100),
    DAY / 10_000,
    day.plannedMinutes,
  );
}

/** How the note of a salary for every day of a pay begins. */
export const WHOLE_SALARY_NOTE = "Monthly salary";

/** A daily wage: planned days less unpaid parts, and public holidays. */
const paidShare = (day: PayDay) =>
  // A freelance day nobody worked is planned but not attended.
  day.scheduled && day.disposition !== "NONWORKING"
    ? DAY - unpaidShare(day)
    : day.holiday
      ? DAY
      : 0;

/** Whether a day gave any pay; a monthly salary pays days off as well. */
export const earnsOn = (
  payType: PaySalary["payType"],
  /** Absent where its time was not closed. */
  day: PayDay | undefined,
) =>
  payType === "MONTHLY"
    ? day === undefined || unpaidShare(day) < DAY
    : day !== undefined && paidShare(day) > 0;

export function calculatePay(input: PayInput): PayResult {
  const lines: PayLine[] = [];
  const issues = new Set<PayIssue>();
  const add = (line: PayLine) => {
    if (line.amountSatang !== 0) lines.push(line);
  };
  let salaryBase = 0;
  let unpaid = 0;
  let overtimePay = 0;
  /* Provident fund base: salary less unpaid time, on membership days only. */
  let pvdBase = 0;
  const { pvd: fund } = input;
  const memberOn = (date: string) =>
    fund !== null &&
    (fund.joinDate === undefined || fund.joinDate <= date) &&
    (fund.leaveDate === undefined || date <= fund.leaveDate);
  const lastSalary = salaryOn(input.salaries, input.to);
  const monthlyNow =
    lastSalary?.payType === "MONTHLY" ? lastSalary.amountSatang : 0;
  const regular = input.kind === "REGULAR";
  const leaves = input.leaves === true;
  const lastPart = !regular || leaves || input.part === input.parts;
  const earlier = input.earlier ?? [];
  /* What this pay's own days earn, without days of earlier pays. */
  let ownSalary = 0;
  const payDaysOf = (
    range: PayDays & { readonly parts: number },
    dates: readonly string[],
  ) => {
    const { segments, missing } = segmentsOf(input, dates);
    if (missing) issues.add("SALARY_MISSING");
    for (const { salary, dates } of segments) {
      const { amountSatang: rate } = salary;
      if (dates.some((date) => !input.days.has(date)))
        issues.add("ATTENDANCE_NOT_CLOSED");
      const known = dates.flatMap((date) => input.days.get(date) ?? []);
      if (salary.payType === "MONTHLY") {
        const { parts } = range;
        const worked = monthlyShare(range, dates);
        const usual = ofMonth(rate, worked, parts);
        const added = mulDiv(rate, worked.added, input.monthDays);
        const amount = usual + added;
        const whole = worked.days === worked.of;
        salaryBase += amount;
        const salaryLine = {
          category: "SALARY",
          code: "SALARY",
          label: "Salary",
          direction: "EARNING",
        } as const;
        add({
          ...salaryLine,
          amountSatang: usual,
          note: whole
            ? `${WHOLE_SALARY_NOTE} ${baht(rate)}${parts > 1 ? ` ÷ ${parts}` : ""}`
            : `${baht(rate)} × ${worked.days}/${worked.of} days${parts > 1 ? ` ÷ ${parts}` : ""}`,
          ...(whole ? {} : { days: worked.days }),
        });
        add({
          ...salaryLine,
          amountSatang: added,
          note: `${baht(rate)} ÷ ${input.monthDays} × ${worked.added} days before the usual start`,
          days: worked.added,
        });
        let cutSoFar = 0;
        // Grouped by kind so each group rounds once, not once a day.
        for (const [code, label, match] of [
          ["ABSENCE", "Unpaid absence", "ABSENT"],
          ["UNPAID_LEAVE", "Unpaid leave", "LEAVE"],
        ] as const) {
          const share = sumSatang(
            known
              .filter((day) =>
                match === "ABSENT"
                  ? day.disposition === "ABSENT"
                  : day.disposition !== "ABSENT",
              )
              .map(unpaidShare),
          );
          const cut = Math.min(
            mulDiv(rate, share, DAY * input.monthDays),
            amount - cutSoFar,
          );
          cutSoFar += cut;
          add({
            category: "UNPAID",
            code,
            label,
            direction: "DEDUCTION",
            amountSatang: cut,
            note: `${baht(rate)} ÷ ${input.monthDays} × ${dayText(share)} days`,
            days: share / DAY,
          });
        }
        unpaid += cutSoFar;
        const member = dates.filter(memberOn);
        if (member.length === dates.length) pvdBase += amount - cutSoFar;
        else if (member.length > 0) {
          // Part of the segment in the fund: its days, less their unpaid time.
          const inFund = monthlyShare(range, member);
          const pay =
            mulDiv(usual, inFund.days, Math.max(1, worked.days)) +
            mulDiv(rate, inFund.added, input.monthDays);
          const share = sumSatang(
            known.filter((day) => memberOn(day.date)).map(unpaidShare),
          );
          pvdBase +=
            pay - Math.min(mulDiv(rate, share, DAY * input.monthDays), pay);
        }
      } else {
        const share = sumSatang(known.map(paidShare));
        const amount = mulDiv(rate, share, DAY);
        salaryBase += amount;
        pvdBase += dates.every(memberOn)
          ? amount
          : mulDiv(
              rate,
              sumSatang(
                known.filter((day) => memberOn(day.date)).map(paidShare),
              ),
              DAY,
            );
        add({
          category: "SALARY",
          code: "DAILY_WAGE",
          label: "Daily wage",
          direction: "EARNING",
          amountSatang: amount,
          note: `${baht(rate)} × ${dayText(share)} paid days`,
          days: share / DAY,
        });
      }
    }
  };
  if (regular) {
    for (const pay of earlier) payDaysOf(pay, pay.dates);
    const before = salaryBase - unpaid;
    payDaysOf(input, datesInRange(input.from, input.to));
    ownSalary = salaryBase - unpaid - before;
    const groups = new Map<
      string,
      { entry: PayOvertime; salary: PaySalary; minutes: number }
    >();
    for (const entry of input.overtime) {
      const salary = salaryOn(input.salaries, entry.date);
      if (salary === undefined) {
        issues.add("SALARY_MISSING");
        continue;
      }
      const key = [
        entry.rateClass,
        entry.multiplierBasisPoints,
        salary.effectiveDate,
      ].join(":");
      const group = groups.get(key) ?? { entry, salary, minutes: 0 };
      group.minutes += entry.minutes;
      groups.set(key, group);
    }
    for (const { entry, salary, minutes } of groups.values()) {
      const dayHours =
        salary.payType === "MONTHLY"
          ? input.monthDays * input.hoursPerDay
          : input.hoursPerDay;
      const amount = mulDiv(
        salary.amountSatang,
        minutes * entry.multiplierBasisPoints,
        dayHours * 60 * 10_000,
      );
      overtimePay += amount;
      add({
        category: "OVERTIME",
        code: entry.rateClass,
        label: entry.rateClass,
        direction: "EARNING",
        amountSatang: amount,
        note: `${baht(salary.amountSatang)} ÷ ${dayHours} h × ${entry.multiplierBasisPoints / 10_000} × ${minutes} min`,
        minutes,
      });
    }
  }

  let regularTaxable = salaryBase - unpaid;
  let laterTaxable = monthlyNow > 0 ? monthlyNow : ownSalary * input.parts;
  let irregularTaxable = overtimePay;
  let ssoWage = salaryBase - unpaid;
  const signed = (row: { direction: string; amountSatang: number }) =>
    row.direction === "EARNING" ? row.amountSatang : -row.amountSatang;

  // Items are monthly amounts: a part month earns its employed days, as
  // salary does, unless the item is paid whole.
  const month = input.month ?? {
    from: input.from,
    to: input.to,
    usualFrom: input.usualFrom,
  };
  const itemsOf = (
    { month: range, items, dates }: PayMonthItems,
    /** Later months get these items too; an earlier month says nothing. */
    current: boolean,
  ) => {
    const monthDays = inclusiveDayCount(range.from, range.to);
    for (const item of items) {
      const promised = () => {
        if (current && item.recurring && item.taxable)
          laterTaxable += signed(item);
      };
      // An item of this month only is not worth more in a longer month.
      const earned = item.recurring
        ? monthlyShare(range, dates)
        : { days: dates.length, of: monthDays, added: 0 };
      const whole =
        item.fullMonth === true ||
        (earned.days === earned.of && earned.added === 0);
      const amount =
        dates.length === 0
          ? 0
          : whole
            ? item.amountSatang
            : ofMonth(item.amountSatang, earned) +
              mulDiv(item.amountSatang, earned.added, input.monthDays);
      let reason = "";
      if (item.perfectAttendance) {
        const known = dates.flatMap((date) => input.days.get(date) ?? []);
        const lost = known.some(
          (day) => day.disposition === "ABSENT" || day.late === true,
        );
        // The promise of the item still shapes the yearly projection.
        if (lost || known.length === 0) {
          promised();
          continue;
        }
        if (known.length < dates.length) issues.add("ATTENDANCE_NOT_CLOSED");
        if (known.some((day) => day.late === null))
          issues.add("ATTENDANCE_RESULT_MISSING");
        reason = "No lateness or absence in the month";
      }
      const share = whole
        ? ""
        : ` × ${earned.days}/${earned.of} days${earned.added > 0 ? ` + ${earned.added} days` : ""}`;
      add({
        category: "ITEM",
        code: item.code,
        label: item.name,
        direction: item.direction,
        amountSatang: amount,
        note:
          (reason || (item.recurring ? "Every pay month" : "This month only")) +
          share,
        sourceId: item.id,
      });
      if (item.direction !== "EARNING") continue;
      if (item.ssoWage) ssoWage += amount;
      if (!item.taxable) continue;
      if (item.recurring) regularTaxable += amount;
      else irregularTaxable += amount;
      // Later months are whole months.
      promised();
    }
  };
  if (regular) {
    for (const one of input.earlierItems ?? []) itemsOf(one, false);
    if (lastPart)
      itemsOf(
        {
          month,
          items: input.items,
          dates:
            input.itemDates ??
            datesInRange(month.from, month.to).filter(input.employedOn),
        },
        true,
      );
  }
  const takenAdjustmentIds: string[] = [];
  /** One-off deductions wait until the net is known; see below. */
  const oneOffDeductions: PayAdjustment[] = [];
  const adjustmentLine = (row: PayAdjustment, note?: string): PayLine => ({
    category: "ADJUSTMENT",
    code: row.kind,
    label: row.label,
    direction: row.direction,
    amountSatang: row.amountSatang,
    note: note ?? (row.taxable ? "One-off, taxable" : "One-off, not taxable"),
    sourceId: row.id,
  });
  if (lastPart)
    for (const row of input.adjustments) {
      if (row.direction !== "EARNING") {
        oneOffDeductions.push(row);
        continue;
      }
      add(adjustmentLine(row));
      takenAdjustmentIds.push(row.id);
      if (row.ssoWage) ssoWage += row.amountSatang;
      if (row.taxable) irregularTaxable += row.amountSatang;
    }
  const deductionsAt = lines.length;

  /* Social Security: the month's contribution less what it already had. */
  const rule = ssoRuleFor(input.payMonth);
  let sso = 0;
  if (input.ssoMember && ssoWage > 0) {
    if (rule === null) issues.add("STATUTORY_RATE_MISSING");
    else {
      const month = input.ssoMonth.wage + ssoWage;
      sso = Math.max(
        0,
        ssoContribution(month, rule) - input.ssoMonth.contribution,
      );
      add({
        category: "SSO",
        code: "SSO",
        label: "Social Security",
        direction: "DEDUCTION",
        amountSatang: sso,
        note: `${rule.rateBasisPoints / 100}% of ${baht(Math.min(Math.max(month, rule.minimumBase), rule.maximumBase))}`,
      });
    }
  }

  /*
   * Provident fund: on salary less unpaid time, never on overtime or
   * allowances, and only for the days of membership.
   */
  const pvdEmployee =
    fund === null ? 0 : percentOf(pvdBase, fund.employeeBasisPoints);
  const pvdEmployer =
    fund === null ? 0 : percentOf(pvdBase, fund.employerBasisPoints);
  add({
    category: "PVD",
    code: "PVD",
    label: "Provident fund",
    direction: "DEDUCTION",
    amountSatang: pvdEmployee,
    note: `${(fund?.employeeBasisPoints ?? 0) / 100}% of ${baht(pvdBase)}`,
  });

  /* Withholding tax. A fixed amount is taken once a month. */
  const taxable = regularTaxable + irregularTaxable;
  let tax = 0;
  let taxNote = "Fixed monthly amount";
  if (input.tax.mode === "FIXED" && regular && taxable > 0) {
    const { amountSatang, taken = 0 } = input.tax;
    tax =
      amountSatang * (input.earlierItems?.length ?? 0) +
      (lastPart ? Math.max(0, amountSatang - taken) : 0);
  }
  if (input.tax.mode === "AUTOMATIC" && taxable > 0) {
    const month = Number(input.payDate.slice(5, 7));
    let monthsLeft = 0;
    for (let later = month + 1; later <= 12; later += 1)
      if (
        input.employedOn(
          `${input.payDate.slice(0, 5)}${String(later).padStart(2, "0")}-01`,
        )
      )
        monthsLeft += 1;
    const paysLeft =
      monthsLeft * input.parts +
      (regular && !leaves ? input.parts - input.part : 0);
    const { yearToDate: ytd } = input;
    const monthlyLater = Math.max(0, laterTaxable);
    const ssoLater =
      input.ssoMember && rule !== null
        ? mulDiv(ssoContribution(monthlyLater, rule), paysLeft, input.parts)
        : 0;
    // Membership that ends in the range pays nothing later.
    const pvdLater = memberOn(input.to)
      ? percentOf(
          mulDiv(monthlyNow, paysLeft, input.parts),
          fund?.employeeBasisPoints ?? 0,
        )
      : 0;
    const due = withholding({
      ytdIncome: ytd.income,
      ytdTax: ytd.tax,
      regularNow: regularTaxable,
      regularLater: mulDiv(monthlyLater, 1, input.parts),
      irregularNow: irregularTaxable,
      paysLeft,
      allowances: input.tax.allowances,
      ssoYear: ytd.sso + sso + ssoLater,
      pvdYear: ytd.pvd + pvdEmployee + pvdLater,
    });
    // A supplementary run never takes the balance regular pay will spread.
    tax = regular ? due.regular + due.irregular : due.irregular;
    taxNote = `Projected over the year, ${paysLeft} more pays`;
  }
  add({
    category: "TAX",
    code: "TAX",
    label: "Withholding tax",
    direction: "DEDUCTION",
    amountSatang: tax,
    note: taxNote,
  });

  const total = (direction: PayLine["direction"]) =>
    sumSatang(
      lines
        .filter((line) => line.direction === direction)
        .map((line) => line.amountSatang),
    );
  const earnings = total("EARNING");

  /*
   * One-off deductions (repayments, instalments) never take the net below
   * zero: a part that does not fit waits for a later pay and the row says
   * how much. A final pay also brings later repayments forward, but only
   * while every deduction other than tax and Social Security stays within
   * one fifth of the pay (Labour Protection Act s.76).
   */
  let room = earnings - total("DEDUCTION");
  let s76Room =
    Math.floor(earnings / S76_DIVISOR) -
    pvdEmployee -
    sumSatang(
      lines
        .filter(
          (line) => line.category === "ITEM" && line.direction === "DEDUCTION",
        )
        .map((line) => line.amountSatang),
    );
  const taken: PayLine[] = [];
  let unrecovered = 0;
  for (const [row, later] of [
    ...oneOffDeductions.map((row) => [row, false] as const),
    ...(lastPart ? (input.laterDeductions ?? []) : []).map(
      (row) => [row, true] as const,
    ),
  ]) {
    const fits =
      row.amountSatang <= room && (!later || row.amountSatang <= s76Room);
    if (!fits) {
      unrecovered += row.amountSatang;
      continue;
    }
    room -= row.amountSatang;
    s76Room -= row.amountSatang;
    taken.push(
      adjustmentLine(
        row,
        later ? "Brought forward to the final pay" : undefined,
      ),
    );
    takenAdjustmentIds.push(row.id);
  }
  lines.splice(deductionsAt, 0, ...taken);
  const deductions = total("DEDUCTION");
  if (earnings < deductions) issues.add("NET_NEGATIVE");
  return {
    lines,
    issues: [...issues],
    earnings,
    deductions,
    net: earnings - deductions,
    taxableIncome: Math.max(0, taxable),
    tax,
    ssoWage: input.ssoMember ? Math.max(0, ssoWage) : 0,
    ssoEmployee: sso,
    // Both sides pay the same Section 33 rate on the same base.
    ssoEmployer: sso,
    pvdEmployee,
    pvdEmployer,
    takenAdjustmentIds,
    unrecovered,
  };
}
