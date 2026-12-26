import { PAYROLL_CODES } from "./navigationHr";

interface Named {
  /** The entry's name in the registry. */
  readonly key: string;
  readonly labelKey: string;
}

/**
 * Entries that open less for some people, and what they are called then.
 * Without the pay figures, Payroll is only the payslip files.
 */
const NARROWER: Readonly<
  Record<
    string,
    {
      /** Whoever holds this permission sees the entry's own name. */
      readonly unless: string;
      readonly labelKey: string;
      /** In the phone's bottom bar, under `Navigation.bar`. */
      readonly barKey: string;
    }
  >
> = {
  "hr.payroll": {
    unless: PAYROLL_CODES.read,
    labelKey: "hrPayslipFiles",
    barKey: "hr.payslipFiles",
  },
};

/** A menu entry, tile or search result under the name its reader knows. */
export function namedFor<Item extends Named>(
  item: Item,
  granted: readonly string[],
): Item & { readonly barKey?: string } {
  const narrower = NARROWER[item.key];
  return narrower === undefined || granted.includes(narrower.unless)
    ? item
    : { ...item, labelKey: narrower.labelKey, barKey: narrower.barKey };
}
