/**
 * One employee's pay for one run. Pure: every figure (salary, frozen days,
 * approved overtime, items, year-to-date totals) arrives as an argument and
 * every result line says how it was reached. Amounts are integer satang;
 * each line rounds half up once.
 *
 * Lateness never reduces pay. It can only cost a perfect-attendance item.
 */
import { datesInRange } from "./calendar";
import { mulDiv, percentOf, sumSatang } from "./money";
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
export interface PayInput {
  readonly kind: "REGULAR" | "SUPPLEMENTARY";
  readonly payMonth: string;
  readonly payDate: string;
  readonly from: string;
  readonly to: string;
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
  readonly tax:
    | { readonly mode: "AUTOMATIC"; readonly allowances: number }
    | { readonly mode: "FIXED"; readonly amountSatang: number }
    | { readonly mode: "NONE" };
  readonly ssoMember: boolean;
  /** Wage and contribution already used in this wage month. */
  readonly ssoMonth: { readonly wage: number; readonly contribution: number };
  /** Null when the employee is not a fund member on the pay date. */
  readonly pvd: {
    readonly employeeBasisPoints: number;
    readonly employerBasisPoints: number;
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
}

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
function segmentsOf(input: PayInput) {
  const segments = new Map<PaySalary, Segment>();
  let missing = false;
  for (const date of datesInRange(input.from, input.to)) {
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

export function calculatePay(input: PayInput): PayResult {
  const lines: PayLine[] = [];
  const issues = new Set<PayIssue>();
  const add = (line: PayLine) => {
    if (line.amountSatang !== 0) lines.push(line);
  };
  let salaryBase = 0;
  let unpaid = 0;
  let overtimePay = 0;
  const lastSalary = salaryOn(input.salaries, input.to);
  const monthlyNow =
    lastSalary?.payType === "MONTHLY" ? lastSalary.amountSatang : 0;
  const regular = input.kind === "REGULAR";
  const lastPart = !regular || input.part === input.parts;
  const days = datesInRange(input.from, input.to);

  if (regular) {
    const { segments, missing } = segmentsOf(input);
    if (missing) issues.add("SALARY_MISSING");
    for (const { salary, dates } of segments) {
      const { amountSatang: rate } = salary;
      if (dates.some((date) => !input.days.has(date)))
        issues.add("ATTENDANCE_NOT_CLOSED");
      const known = dates.flatMap((date) => input.days.get(date) ?? []);
      if (salary.payType === "MONTHLY") {
        const whole = dates.length === days.length;
        const amount = whole
          ? mulDiv(rate, 1, input.parts)
          : mulDiv(rate, dates.length, days.length * input.parts);
        salaryBase += amount;
        add({
          category: "SALARY",
          code: "SALARY",
          label: "Salary",
          direction: "EARNING",
          amountSatang: amount,
          note: whole
            ? `Monthly salary ${baht(rate)}${input.parts > 1 ? ` ÷ ${input.parts}` : ""}`
            : `${baht(rate)} × ${dates.length}/${days.length} days${input.parts > 1 ? ` ÷ ${input.parts}` : ""}`,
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
          });
        }
        unpaid += cutSoFar;
      } else {
        // Paid days: planned days less unpaid parts, and public holidays.
        const share = sumSatang(
          known.map((day) =>
            // A freelance day nobody worked is planned but not attended.
            day.scheduled && day.disposition !== "NONWORKING"
              ? DAY - unpaidShare(day)
              : day.holiday
                ? DAY
                : 0,
          ),
        );
        const amount = mulDiv(rate, share, DAY);
        salaryBase += amount;
        add({
          category: "SALARY",
          code: "DAILY_WAGE",
          label: "Daily wage",
          direction: "EARNING",
          amountSatang: amount,
          note: `${baht(rate)} × ${dayText(share)} paid days`,
        });
      }
    }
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
      });
    }
  }

  let regularTaxable = salaryBase - unpaid;
  let laterTaxable = monthlyNow > 0 ? monthlyNow : regularTaxable * input.parts;
  let irregularTaxable = overtimePay;
  let ssoWage = salaryBase - unpaid;
  const signed = (row: { direction: string; amountSatang: number }) =>
    row.direction === "EARNING" ? row.amountSatang : -row.amountSatang;

  if (regular && lastPart)
    for (const item of input.items) {
      let reason = "";
      if (item.perfectAttendance) {
        const rows = [...input.days.values()].filter((day) =>
          input.employedOn(day.date),
        );
        const absent = rows.some((day) => day.disposition === "ABSENT");
        if (!absent && rows.some((day) => day.late === null))
          issues.add("ATTENDANCE_RESULT_MISSING");
        if (absent || rows.length === 0 || rows.some((day) => day.late)) {
          // The promise of the item still shapes the yearly projection.
          if (item.recurring && item.taxable) laterTaxable += signed(item);
          continue;
        }
        reason = "No lateness or absence in the range";
      }
      add({
        category: "ITEM",
        code: item.code,
        label: item.name,
        direction: item.direction,
        amountSatang: item.amountSatang,
        note:
          reason || (item.recurring ? "Every pay month" : "This month only"),
        sourceId: item.id,
      });
      if (item.direction === "EARNING") {
        if (item.ssoWage) ssoWage += item.amountSatang;
        if (item.taxable) {
          if (item.recurring) {
            regularTaxable += item.amountSatang;
            laterTaxable += item.amountSatang;
          } else irregularTaxable += item.amountSatang;
        }
      }
    }
  if (lastPart)
    for (const row of input.adjustments) {
      add({
        category: "ADJUSTMENT",
        code: row.kind,
        label: row.label,
        direction: row.direction,
        amountSatang: row.amountSatang,
        note: row.taxable ? "One-off, taxable" : "One-off, not taxable",
        sourceId: row.id,
      });
      if (row.direction !== "EARNING") continue;
      if (row.ssoWage) ssoWage += row.amountSatang;
      if (row.taxable) irregularTaxable += row.amountSatang;
    }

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

  /* Provident fund: on salary, never on overtime or allowances. */
  const pvdEmployee =
    input.pvd === null
      ? 0
      : percentOf(salaryBase, input.pvd.employeeBasisPoints);
  const pvdEmployer =
    input.pvd === null
      ? 0
      : percentOf(salaryBase, input.pvd.employerBasisPoints);
  add({
    category: "PVD",
    code: "PVD",
    label: "Provident fund",
    direction: "DEDUCTION",
    amountSatang: pvdEmployee,
    note: `${(input.pvd?.employeeBasisPoints ?? 0) / 100}% of ${baht(salaryBase)}`,
  });

  /* Withholding tax. A fixed amount is taken once a month. */
  const taxable = regularTaxable + irregularTaxable;
  let tax = 0;
  let taxNote = "Fixed monthly amount";
  if (input.tax.mode === "FIXED" && regular && lastPart && taxable > 0)
    tax = input.tax.amountSatang;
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
      monthsLeft * input.parts + (regular ? input.parts - input.part : 0);
    const { yearToDate: ytd } = input;
    const monthlyLater = Math.max(0, laterTaxable);
    const ssoLater =
      input.ssoMember && rule !== null
        ? mulDiv(ssoContribution(monthlyLater, rule), paysLeft, input.parts)
        : 0;
    const pvdLater = percentOf(
      mulDiv(monthlyNow, paysLeft, input.parts),
      input.pvd?.employeeBasisPoints ?? 0,
    );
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
  };
}
