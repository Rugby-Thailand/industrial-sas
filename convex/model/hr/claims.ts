/** Expense and advance arithmetic. Amounts are integer satang. Pure. */
import { isSatang, mulDiv, percentOf, sumSatang } from "./money";

export const MAX_EXPENSE_LINES = 20;
export const MAX_INSTALLMENTS = 60;

/** Equal parts; the leading parts carry the odd satang. */
export function splitEvenly(total: number, parts: number): readonly number[] {
  const base = Math.floor(total / parts);
  const extra = total - base * parts;
  return Array.from({ length: parts }, (_, index) =>
    index < extra ? base + 1 : base,
  );
}

export const isPositiveSatang = (value: unknown): value is number =>
  isSatang(value) && value > 0;

/** One payment per tax treatment, so payroll taxes only what is income. */
export function groupByTax<Line extends { readonly amountSatang: number }>(
  lines: readonly Line[],
  isTaxable: (line: Line) => boolean,
): readonly { readonly taxable: boolean; readonly amountSatang: number }[] {
  return [false, true].flatMap((taxable) => {
    const amounts = lines
      .filter((line) => isTaxable(line) === taxable)
      .map((line) => line.amountSatang);
    return amounts.length === 0
      ? []
      : [{ taxable, amountSatang: sumSatang(amounts) }];
  });
}

export interface AdvanceLimits {
  readonly maxAmountSatang?: number | undefined;
  readonly maxSalaryBasisPoints?: number | undefined;
  readonly maxDailyWageDays?: number | undefined;
}
export interface PayBasis {
  readonly payType: "MONTHLY" | "DAILY";
  readonly amountSatang: number;
}
/** Whether the limits cannot be worked out without the employee's pay. */
export const needsPay = (limits: AdvanceLimits) =>
  limits.maxSalaryBasisPoints !== undefined ||
  limits.maxDailyWageDays !== undefined;

/** The most the employee may owe, or undefined when nothing caps it. */
export function advanceCeiling(
  limits: AdvanceLimits,
  pay: PayBasis | null,
): number | undefined {
  const caps = [limits.maxAmountSatang];
  if (pay?.payType === "MONTHLY" && limits.maxSalaryBasisPoints !== undefined)
    caps.push(percentOf(pay.amountSatang, limits.maxSalaryBasisPoints));
  if (pay?.payType === "DAILY" && limits.maxDailyWageDays !== undefined)
    caps.push(mulDiv(pay.amountSatang, limits.maxDailyWageDays, 1));
  const known = caps.filter((cap): cap is number => cap !== undefined);
  return known.length === 0 ? undefined : Math.min(...known);
}
