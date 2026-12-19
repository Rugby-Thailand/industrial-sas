/**
 * Thai statutory payroll figures, effective-dated, and the arithmetic on
 * them. All amounts are integer satang. Sources: Section 33 wage-base
 * regulation B.E. 2568 (SSO ceilings) and the Revenue Department's salary
 * tax schedule in force since tax year 2017. Review each new year.
 */
import { mulDiv, percentOf } from "./money";

interface SsoRule {
  /** First wage month (YYYY-MM) the rule covers. */
  readonly from: string;
  readonly rateBasisPoints: number;
  readonly minimumBase: number;
  readonly maximumBase: number;
}
const SSO_RULES: readonly SsoRule[] = [
  ["2026-01", 1_750_000],
  ["2029-01", 2_000_000],
  ["2032-01", 2_300_000],
].map(([from, maximumBase]) => ({
  from: from as string,
  rateBasisPoints: 500,
  minimumBase: 165_000,
  maximumBase: maximumBase as number,
}));

export const ssoRuleFor = (wageMonth: string): SsoRule | null =>
  SSO_RULES.filter((rule) => rule.from <= wageMonth).at(-1) ?? null;

/**
 * One side's Section 33 contribution for a whole wage month, to the whole
 * baht (50 satang rounds up). No wage in the month means no contribution.
 */
export function ssoContribution(wage: number, rule: SsoRule): number {
  if (wage <= 0) return 0;
  const base = Math.min(Math.max(wage, rule.minimumBase), rule.maximumBase);
  return mulDiv(base, rule.rateBasisPoints, 10_000 * 100) * 100;
}

/** [upper bound of the slice, rate]; the last slice has no bound. */
const TAX_SLICES: readonly (readonly [number, number])[] = [
  [150_000_00, 0],
  [300_000_00, 500],
  [500_000_00, 1000],
  [750_000_00, 1500],
  [1_000_000_00, 2000],
  [2_000_000_00, 2500],
  [5_000_000_00, 3000],
  [Number.MAX_SAFE_INTEGER, 3500],
];
const EXPENSE_CAP = 100_000_00;
export const DEFAULT_ALLOWANCES = 60_000_00;
/** Provident fund savings deductible or exempt per year, with other funds. */
const PVD_RELIEF_CAP = 500_000_00;

/** Tax on annual taxable income (after expenses and allowances). */
export function taxOnTaxable(taxable: number): number {
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of TAX_SLICES) {
    if (taxable <= lower) break;
    tax += percentOf(Math.min(taxable, upper) - lower, rate);
    lower = upper;
  }
  return tax;
}

/** Annual salary tax from projected income and the employee's reliefs. */
export function annualTax(input: {
  readonly income: number;
  readonly allowances: number;
  readonly ssoPaid: number;
  readonly pvdPaid: number;
}): number {
  const expenses = Math.min(mulDiv(input.income, 1, 2), EXPENSE_CAP);
  return taxOnTaxable(
    Math.max(
      0,
      input.income -
        expenses -
        input.allowances -
        input.ssoPaid -
        Math.min(input.pvdPaid, PVD_RELIEF_CAP),
    ),
  );
}

/**
 * Withholding for one payment. Regular income is projected over the pays
 * left this year and the unpaid balance of its annual tax spread evenly;
 * irregular income (overtime, bonus) carries its whole extra tax now. With
 * no pays left the year is settled exactly; an overpayment withholds zero.
 */
export function withholding(input: {
  readonly ytdIncome: number;
  readonly ytdTax: number;
  readonly regularNow: number;
  readonly regularLater: number;
  readonly irregularNow: number;
  readonly paysLeft: number;
  readonly allowances: number;
  readonly ssoYear: number;
  readonly pvdYear: number;
}): { readonly regular: number; readonly irregular: number } {
  const regular =
    input.ytdIncome + input.regularNow + input.regularLater * input.paysLeft;
  const tax = (income: number) =>
    annualTax({
      income,
      allowances: input.allowances,
      ssoPaid: input.ssoYear,
      pvdPaid: input.pvdYear,
    });
  const regularTax = tax(regular);
  const spread = mulDiv(
    Math.max(0, regularTax - input.ytdTax),
    1,
    input.paysLeft + 1,
  );
  const extra = tax(regular + input.irregularNow) - regularTax;
  // Tax already withheld beyond the regular need covers the extra first.
  const over = Math.max(0, input.ytdTax - regularTax);
  return { regular: spread, irregular: Math.max(0, extra - over) };
}
