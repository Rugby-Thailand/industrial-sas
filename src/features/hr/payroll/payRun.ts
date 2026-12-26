import type { RefValue } from "@/lib/convex/clientRef";
import type { payrollRefs } from "@/lib/convex/payrollApi";
import { dateFormat, intlLocale } from "@/lib/dateFormat";

import { addDays } from "../format";
import { periodName } from "../periods/month";

export type PayMonth = Extract<
  RefValue<typeof payrollRefs.month>,
  { ok: true }
>;
export type PayRun = PayMonth["runs"][number];
type EveryRow = Extract<
  RefValue<typeof payrollRefs.rows>,
  { written: true }
>["items"][number];
/** Both come with everybody's rows only, which payments are recorded from. */
export type PayRow = Omit<EveryRow, "via" | "files"> &
  Partial<Pick<EveryRow, "via" | "files">>;
export type PayLine = Pick<
  PayRow["lines"][number],
  "category" | "code" | "label" | "direction" | "amountSatang"
> & { readonly minutes?: number; readonly days?: number };
type Proposal = Extract<RefValue<typeof payrollRefs.proposal>, { ok: true }>;
export type PaySite = Proposal["sites"][number];

export const PAY_STEPS = [
  "TIME",
  "CALCULATE",
  "CHECK",
  "APPROVE",
  "PAY",
  "SLIPS",
] as const;
export type PayStep = (typeof PAY_STEPS)[number];

/** Where a run stands: the step to do next, or null when all are done. */
export function payStep(
  run: Pick<PayRun, "status" | "totals" | "daysOpen"> | undefined,
  /** Whether every workplace has closed the time the run pays. */
  timeClosed: boolean,
): PayStep | null {
  switch (run?.status) {
    case "CALCULATED":
      return run.totals.blocked > 0 || run.daysOpen ? "CHECK" : "APPROVE";
    case "CONFIRMED":
      return "PAY";
    // The payslip of each person follows their payment by itself.
    case "PAID":
      return null;
    default:
      return timeClosed ? "CALCULATE" : "TIME";
  }
}

/** Calculated, with nothing left to settle before somebody approves it. */
export const waitsForApproval = (run: PayRun) =>
  run.status === "CALCULATED" &&
  run.work === null &&
  run.totals.blocked === 0 &&
  run.totals.employees > 0 &&
  !run.daysOpen;

const isApproved = ({ status }: Pick<PayRun, "status">) =>
  status === "CONFIRMED" || status === "PAID";
/** Everybody is paid; while nobody is paid from here, approved is the end. */
export const isFinished = (run: Pick<PayRun, "status">, paymentsOn: boolean) =>
  paymentsOn ? run.status === "PAID" : isApproved(run);

/** How many pays the month has: as approved, else as the settings say now. */
export const partsOf = (
  runs: readonly PayRun[],
  frequency: "ONCE" | "TWICE" | undefined,
): number =>
  runs.find(isApproved)?.parts ??
  (frequency === undefined
    ? Math.max(1, ...runs.map((run) => run.parts))
    : frequency === "TWICE"
      ? 2
      : 1);

/** Closed attendance covers every day from `from` to `to`. */
export function placeClosed(
  { periods }: Pick<PaySite, "periods">,
  from: string,
  to: string,
): boolean {
  let next = from;
  for (const period of [...periods].sort((a, b) =>
    a.from.localeCompare(b.from),
  )) {
    if (period.from > next) return false;
    if (period.status !== "CLOSED") continue;
    if (period.to >= next) next = addDays(period.to, 1);
    if (next > to) return true;
  }
  return false;
}

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
/** A pay month from the address, or null when it is not one. */
export const readPayMonth = (value: string | null): string | null =>
  value !== null && MONTH.test(value) ? value : null;

export function shiftMonth(payMonth: string, by: number): string {
  const index =
    Number(payMonth.slice(0, 4)) * 12 + Number(payMonth.slice(5)) - 1 + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** “ธันวาคม”, with its year once it is about a year old. */
export const payMonthName = (
  payMonth: string,
  locale: string,
  today: string | undefined,
) =>
  periodName(
    {
      startDate: `${payMonth}-01`,
      endDate: monthEnd(payMonth),
    },
    locale,
    today,
  );

/** “พ.ย.”: another month beside the one on the page. */
export const shortMonth = (payMonth: string, locale: string) =>
  dateFormat(intlLocale(locale), { month: "short", timeZone: "UTC" }).format(
    new Date(`${payMonth}-01T00:00:00Z`),
  );

/** “2569” in Thai, “2026” in English. */
export const yearOf = (date: string, locale: string) =>
  dateFormat(intlLocale(locale), { year: "numeric", timeZone: "UTC" })
    .formatToParts(new Date(`${date}T00:00:00Z`))
    .find(({ type }) => type === "year")!.value;

/** The last day of a pay month. */
export const monthEnd = (payMonth: string) =>
  addDays(`${shiftMonth(payMonth, 1)}-01`, -1);

/** “26 พ.ย. – 25 ธ.ค.”. */
export const payRangeText = (from: string, to: string, locale: string) =>
  dateFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));

/** A bank file somebody has, which the bank may still pay. */
export const bankFileOut = (run: Pick<PayRun, "bankFiles">) =>
  run.bankFiles.some((file) => file.withdrawn === null);

/** Whole files the bank may still pay, newest first. */
export const wholeFiles = (run: Pick<PayRun, "bankFiles">) =>
  run.bankFiles.filter((file) => file.withdrawn === null && file.whole);

/** Dates of its own: somebody gave them, or an earlier run had them. */
export const hasOwnDates = (run: Pick<PayRun, "ownDates" | "chosen">) =>
  run.ownDates === true || run.chosen !== null;

/** What the line adds to the pay, or takes from it. */
export const signedAmount = (line: PayLine) =>
  line.direction === "EARNING" ? line.amountSatang : -line.amountSatang;

type LineText = (key: string, values?: Record<string, number>) => string;
const PER_TIME: ReadonlySet<string> = new Set([
  "WORKDAY_OT",
  "HOLIDAY_WORK",
  "HOLIDAY_OT",
]);
const PER_DAY: ReadonlySet<string> = new Set([
  "DAILY_WAGE",
  "ABSENCE",
  "UNPAID_LEAVE",
]);
const WHOLE: ReadonlySet<string> = new Set(["SALARY", "SSO", "TAX", "PVD"]);

/**
 * The name of one amount: “โอที 10 ชม.”. What the company named itself, an
 * allowance or a one-off, keeps its own name.
 */
export function lineName(line: PayLine, t: LineText): string {
  if (line.category === "ITEM" || line.category === "ADJUSTMENT")
    return line.label;
  const short = (value: number) => Math.round(value * 100) / 100;
  if (PER_TIME.has(line.code) && line.minutes !== undefined)
    return t(line.code, { hours: short(line.minutes / 60) });
  if (line.code === "SALARY" && line.days !== undefined)
    return t("SALARY_PART", { days: short(line.days) });
  if (PER_DAY.has(line.code) && line.days !== undefined)
    return t(line.code, { days: short(line.days) });
  return WHOLE.has(line.code) ? t(line.code) : line.label;
}
