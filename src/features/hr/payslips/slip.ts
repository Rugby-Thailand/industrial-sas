import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import type { payrollRefs } from "@/lib/convex/payrollApi";

type Own = Extract<
  RefValue<typeof payrollRefs.ownSlips>,
  { ok: true }
>["items"][number];
export type ImportedList = Extract<
  RefValue<typeof hrRefs.payslips>,
  { ok: true }
>;
type Imported = ImportedList["items"][number];

/** One payslip, whether it was calculated here or came as a file. */
export interface Slip {
  readonly id: string;
  readonly source: "PAYROLL" | "IMPORT";
  /** “2026-12”: the month it pays. */
  readonly month: string;
  readonly from: string;
  readonly to: string;
  readonly payDate: string;
  /** Somebody recorded the payment here. */
  readonly paid: boolean;
  /** It replaced one that was already out. */
  readonly corrected: boolean;
}

export const payrollSlip = (row: Own): Slip => ({
  id: row.id,
  source: "PAYROLL",
  month: row.payMonth,
  from: row.from,
  to: row.to,
  payDate: row.payDate,
  paid: row.paid,
  corrected: false,
});

/**
 * A file names no pay month, so it is the one its period ends in. It gives the
 * day of payment; whether anybody was paid is recorded nowhere here.
 */
export const importedSlip = (row: Imported): Slip => ({
  id: row.id,
  source: "IMPORT",
  month: row.to.slice(0, 7),
  from: row.from,
  to: row.to,
  payDate: row.paymentDate,
  paid: false,
  corrected: row.version > 1,
});

/** Both kinds as one list, the newest pay first. */
export const newestFirst = (slips: readonly Slip[]): readonly Slip[] =>
  [...slips].sort(
    (a, b) =>
      b.payDate.localeCompare(a.payDate) || b.month.localeCompare(a.month),
  );

/** Months with more than one payslip: their pay dates tell them apart. */
export function sharedMonths(slips: readonly Slip[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { month } of slips)
    if (seen.has(month)) shared.add(month);
    else seen.add(month);
  return shared;
}
