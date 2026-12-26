/**
 * Which days a pay run covers. A run goes on where the last approved one
 * ended, whatever the settings say since; the settings give where it ends.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  payAfter,
  payDateOf,
  payDates,
  type PayBefore,
  type PayDates,
  type PayrollCalendar,
} from "../model/hr/payrollSchedule";
import { addMonths } from "./payAdjustments";
import { MAX_BATCH, type Row, type Run, type Settings } from "./payrollShared";
import { fail, isRefusal, type Refusal } from "./shared";

/** Runs of one month: two halves, own runs and supplementary ones. */
export const MAX_MONTH_RUNS = 200;
/** How long after its month a run for chosen people may still pay. */
export const MAX_PAY_DELAY_MONTHS = 24;
type PayType = Run["payType"];

export const isApproved = ({ status }: Pick<Run, "status">) =>
  status === "CONFIRMED" || status === "PAID";
/** A regular run for everybody, and not one for chosen people. */
export const isWholeCompany = (run: Run) =>
  run.kind === "REGULAR" &&
  run.status !== "CANCELLED" &&
  run.employeeIds === undefined;
export const sharePayType = (one: PayType, other: PayType) =>
  one === "ALL" || other === "ALL" || one === other;

export const runsOfMonth = async (
  ctx: TenantFunctionContext,
  payMonth: string,
) =>
  await ctx.tenantDb
    .byIndex<Run>("hrPayrollRuns", "by_orgId_payMonth", [
      { field: "payMonth", value: payMonth },
    ])
    .all(MAX_MONTH_RUNS);

/** The runs of a month, read once however many people ask for them. */
export type MonthRuns = (payMonth: string) => Promise<readonly Run[]>;
export function monthRuns(ctx: TenantFunctionContext): MonthRuns {
  const known = new Map<string, Promise<readonly Run[]>>();
  return (payMonth) => {
    let runs = known.get(payMonth);
    if (runs === undefined) {
      runs = runsOfMonth(ctx, payMonth);
      known.set(payMonth, runs);
    }
    return runs;
  };
}

/** Later pay months first, then the later half, then the later last day. */
const newestFirst = (a: Run, b: Run) =>
  b.payMonth.localeCompare(a.payMonth) ||
  b.part - a.part ||
  b.to.localeCompare(a.to);

/** The newest approved run for everybody, or null before the first one. */
async function lastApproved(
  ctx: TenantFunctionContext,
): Promise<Run | null | Refusal> {
  const found: Run[] = [];
  for (const status of ["CONFIRMED", "PAID"] as const) {
    const newest = await ctx.tenantDb
      .byIndex<Run>("hrPayrollRuns", "by_orgId_status_payMonth", [
        { field: "status", value: status },
      ])
      .take(MAX_BATCH, "desc");
    const whole = newest.filter(isWholeCompany);
    if (whole.length === 0 && newest.length === MAX_BATCH)
      return fail("CAPACITY_DATA_LIMIT");
    found.push(...whole);
  }
  return found.sort(newestFirst)[0] ?? null;
}

/**
 * The approved run a pay goes on from: the newest one for everybody of its
 * pay type in the same month or the one before. A run for chosen people
 * never moves the company's dates.
 */
async function approvedBefore(
  ctx: TenantFunctionContext,
  run: Pick<Run, "payMonth" | "part" | "payType">,
): Promise<Run | null> {
  const months = await Promise.all(
    [run.payMonth, addMonths(run.payMonth, -1)].map((payMonth) =>
      runsOfMonth(ctx, payMonth),
    ),
  );
  return (
    months
      .flat()
      .filter(
        (one) =>
          isWholeCompany(one) &&
          isApproved(one) &&
          sharePayType(one.payType, run.payType) &&
          (one.payMonth < run.payMonth || one.part < run.part),
      )
      .sort(newestFirst)[0] ?? null
  );
}

const approvedAfter = (one: Run, run: Run) =>
  (one.confirmedAt ?? 0) > (run.confirmedAt ?? 0);

/** Approved runs of these pay months, looked through together. */
const MAX_APPROVED = 500;
async function someApproved(
  ctx: TenantFunctionContext,
  payMonths: {
    readonly lower: { readonly value: string; readonly inclusive: boolean };
    readonly upper?: { readonly value: string; readonly inclusive: boolean };
  },
  counts: (one: Run) => boolean | Promise<boolean>,
): Promise<boolean> {
  for (const status of ["CONFIRMED", "PAID"] as const) {
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Run>(
        "hrPayrollRuns",
        "by_orgId_status_payMonth",
        [{ field: "status", value: status }],
        { field: "payMonth", ...payMonths },
      )
      .upTo(MAX_APPROVED);
    // What was not looked at may count on the run, so it stays closed.
    if (truncated) return true;
    for (const one of rows) if (await counts(one)) return true;
  }
  return false;
}

/** Whether a run pays anybody this one pays; one for everybody does. */
async function sharesPeople(ctx: TenantFunctionContext, one: Run, run: Run) {
  if (one.employeeIds === undefined) return true;
  for (const employeeId of one.employeeIds) {
    const row = await ctx.tenantDb
      .byIndex<Row>("hrPayrollRows", "by_orgId_runId_employeeId", [
        { field: "runId", value: run._id },
        { field: "employeeId", value: employeeId },
      ])
      .first();
    if (row !== null) return true;
  }
  return false;
}

/**
 * Whether pay approved since was worked out on top of this run: its tax and
 * social security count what this run paid. That is the other half of the
 * month, whatever was approved in the month since, and every later month;
 * also an earlier month's run for some of the same people, approved since and
 * paid in the same tax year. A run for chosen people comes after the months
 * it was approved behind, so only what was approved since counts on it.
 */
export async function laterApproved(
  ctx: TenantFunctionContext,
  run: Run,
): Promise<boolean> {
  const whole = isWholeCompany(run);
  const sameMonth = (await runsOfMonth(ctx, run.payMonth)).some(
    (one) =>
      one._id !== run._id &&
      isApproved(one) &&
      sharePayType(one.payType, run.payType) &&
      ((whole && isWholeCompany(one) && one.part > run.part) ||
        approvedAfter(one, run)),
  );
  if (sameMonth) return true;
  const later = await someApproved(
    ctx,
    { lower: { value: run.payMonth, inclusive: false } },
    (one) => whole || approvedAfter(one, run),
  );
  if (later) return true;
  const taxYear = run.payDate.slice(0, 4);
  return await someApproved(
    ctx,
    {
      lower: {
        value: addMonths(`${taxYear}-01`, -MAX_PAY_DELAY_MONTHS),
        inclusive: true,
      },
      upper: { value: run.payMonth, inclusive: false },
    },
    async (one) =>
      approvedAfter(one, run) &&
      one.payDate.slice(0, 4) === taxYear &&
      sharePayType(one.payType, run.payType) &&
      (await sharesPeople(ctx, one, run)),
  );
}

/** The day a run pays: one somebody set for it, else what the settings say. */
export const currentPayDate = (
  run: Pick<Run, "payMonth" | "payDate" | "ownPayDate">,
  settings: PayrollCalendar,
) => (run.ownPayDate ? run.payDate : payDateOf(settings, run.payMonth));

/** The dates of a run as they are today, or why it has none. */
export async function datesOf(
  ctx: TenantFunctionContext,
  settings: PayrollCalendar,
  run: Pick<Run, "payMonth" | "payType"> & { readonly part: 1 | 2 },
): Promise<(PayDates & { readonly payDate: string }) | Refusal> {
  const dates = payDates(
    settings,
    run.payMonth,
    run.part,
    await approvedBefore(ctx, run),
  );
  return dates === null
    ? fail("PAY_DAYS_NONE", "payMonth")
    : { ...dates, payDate: payDateOf(settings, run.payMonth) };
}

/**
 * The dates and the half of a regular run. A run for chosen people pays the
 * days the company's own run of that half paid, whatever the settings say now.
 */
export async function regularDates(
  ctx: TenantFunctionContext,
  settings: Settings,
  run: Pick<Run, "payMonth" | "payType"> & { readonly part?: number },
  chosen: boolean,
) {
  const parts = settings.frequency === "TWICE" ? 2 : 1;
  const part = run.part ?? parts;
  const whole = chosen
    ? (await runsOfMonth(ctx, run.payMonth)).find(
        (one) =>
          isWholeCompany(one) &&
          isApproved(one) &&
          one.part === part &&
          sharePayType(one.payType, run.payType),
      )
    : undefined;
  if (whole !== undefined) {
    const { from, to, usualFrom, month } = whole;
    return { part, parts: whole.parts, from, to, usualFrom, month };
  }
  if ((part !== 1 && part !== 2) || part > parts)
    return fail("PAY_PART_INVALID", "part");
  const dates = await datesOf(ctx, settings, { ...run, part });
  if (isRefusal(dates)) return dates;
  const { payDate: _payDate, ...range } = dates;
  return { part, parts, usualFrom: undefined, ...range };
}

/** What the settings give the next pay, for the page that changes them. */
export async function nextDates(
  ctx: TenantFunctionContext,
  settings: PayrollCalendar,
  /** The month to show while nothing was ever approved. */
  fallback: string,
) {
  const last = await lastApproved(ctx);
  if (isRefusal(last)) return last;
  const next =
    last === null
      ? { payMonth: fallback, part: 1 as const }
      : payAfter(last, settings.frequency);
  if (next === null) return fail("PAY_MONTH_HALF_DONE", "frequency");
  const parts: PayDates[] = [];
  let before: PayBefore | null = last;
  for (const part of settings.frequency === "TWICE" && next.part === 1
    ? ([1, 2] as const)
    : [next.part]) {
    const dates = payDates(settings, next.payMonth, part, before);
    if (dates === null)
      return fail(
        "PAY_DAYS_NONE",
        settings.frequency === "TWICE" && part === 1
          ? "midCutOffDay"
          : "cutOffDay",
      );
    parts.push(dates);
    before = { ...dates, payMonth: next.payMonth, part, parts: 2 };
  }
  return {
    payMonth: next.payMonth,
    after: last?.to ?? null,
    parts,
    payDate: payDateOf(settings, next.payMonth),
  };
}
