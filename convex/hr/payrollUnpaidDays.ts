/**
 * Employed days that no approved run paid: somebody was entered late, or left
 * out. The next run finds them, names the person, and is not approved before
 * somebody has said what becomes of the days (`payrollUnpaid.ts`).
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, datesInRange } from "../model/hr/calendar";
import { payRange, type PayDays } from "../model/hr/payrollSchedule";
import { addMonths } from "./payAdjustments";
import {
  isApproved,
  isWholeCompany,
  sharePayType,
  type MonthRuns,
} from "./payrollDates";
import type { Row, Run, Settings } from "./payrollShared";
import { employedInRange, employmentOf, type Employee } from "./shared";
import { isEmployedOn } from "../model/hr/schedule";

export type UnpaidDays = Doc<"hrUnpaidDays">;
const TABLE = "hrUnpaidDays";
/** Approved runs read to find the company's first one. */
const FIRST_RUNS = 50;
/** Pays read back per person; days before the oldest of them count as paid. */
const LAST_ROWS = 60;
const MAX_STATEMENTS = 100;
/** About three months of days: what one pay takes along from earlier ones. */
export const MAX_DAYS_HERE = 93;

/**
 * The first day the company's payroll here covers, or null before its first
 * approved run. Earlier days were another payroll's to pay.
 */
export async function firstPaidDay(
  ctx: TenantFunctionContext,
  payType: Run["payType"],
): Promise<string | null> {
  const starts: string[] = [];
  for (const status of ["CONFIRMED", "PAID"] as const) {
    const first = (
      await ctx.tenantDb
        .byIndex<Run>("hrPayrollRuns", "by_orgId_status_payMonth", [
          { field: "status", value: status },
        ])
        .take(FIRST_RUNS)
    ).find((run) => isWholeCompany(run) && sharePayType(run.payType, payType));
    if (first !== undefined) starts.push(first.from);
  }
  return starts.sort()[0] ?? null;
}

/** What the run knows about one person's days so far. */
const entriesOf = async (
  ctx: TenantFunctionContext,
  run: Run,
  employeeId: Employee["_id"],
) =>
  await ctx.tenantDb
    .byIndex<UnpaidDays>(TABLE, "by_orgId_runId_employeeId", [
      { field: "runId", value: run._id },
      { field: "employeeId", value: employeeId },
    ])
    .all(MAX_STATEMENTS);

/** What a run finds about one person's days before it. */
export interface Before {
  /** The days nobody paid, oldest first. */
  readonly dates: readonly string[];
  /** The agreement to pay exactly these days in this run. */
  readonly here: boolean;
  /** Whether somebody stated that no pay is owed for a day. */
  readonly waived: (date: string) => boolean;
}
export const summaryOf = (dates: readonly string[]) => ({
  from: dates[0]!,
  to: dates.at(-1)!,
  days: dates.length,
});

export async function daysBefore(
  ctx: TenantFunctionContext,
  run: Run,
  since: string | null,
  employee: Employee,
): Promise<Before | null> {
  const last = addDays(run.from, -1);
  if (since === null || since > last || !employedInRange(employee, since, last))
    return null;
  const statements: UnpaidDays[] = [];
  for (const one of await ctx.tenantDb
    .byIndex<UnpaidDays>(TABLE, "by_orgId_employeeId_status_to", [
      { field: "employeeId", value: employee._id },
      { field: "status", value: "NOTHING" },
    ])
    .all(MAX_STATEMENTS)) {
    // One made in a run that was dropped never went past an approver.
    const its =
      one.runId === run._id
        ? run
        : await ctx.tenantDb.get<Run>("hrPayrollRuns", one.runId);
    if (its !== null && (its._id === run._id || isApproved(its)))
      statements.push(one);
  }
  const within =
    (ranges: readonly { readonly from: string; readonly to: string }[]) =>
    (date: string) =>
      ranges.some((one) => one.from <= date && date <= one.to);
  const waived = within(statements);
  const newest = await ctx.tenantDb
    .byIndex<Row>(
      "hrPayrollRows",
      "by_orgId_employeeId_posted_to",
      [
        { field: "employeeId", value: employee._id },
        { field: "posted", value: true },
      ],
      { field: "to", lower: { value: since, inclusive: true } },
    )
    .take(LAST_ROWS, "desc");
  const paid = within(
    newest.filter((row) => row.kind === "REGULAR" && row.runId !== run._id),
  );
  const employment = employmentOf(employee);
  const dates = datesInRange(
    [
      since,
      employee.employmentStartDate,
      newest.length === LAST_ROWS ? newest.at(-1)!.from : since,
    ]
      .sort()
      .at(-1)!,
    last,
  ).filter(
    (date) => isEmployedOn(employment, date) && !paid(date) && !waived(date),
  );
  if (dates.length === 0) return { dates, here: false, waived };
  const { from, to, days } = summaryOf(dates);
  const agreed = (await entriesOf(ctx, run, employee._id)).find(
    (row) => row.status === "HERE",
  );
  return {
    dates,
    // An agreement on other days is none: somebody has to look again.
    here: agreed?.from === from && agreed.to === to && agreed.days === days,
    waived,
  };
}

/** The pay months days can belong to: each month's days, or the next one's. */
export function payMonthsOf({
  from,
  to,
}: {
  readonly from: string;
  readonly to: string;
}): readonly string[] {
  const months: string[] = [];
  const last = addMonths(to.slice(0, 7), 1);
  for (let month = from.slice(0, 7); month <= last; month = addMonths(month, 1))
    months.push(month);
  return months;
}

/** One earlier pay some of the days belong to. */
export interface EarlierPay extends PayDays {
  readonly payMonth: string;
  readonly part: number;
  readonly parts: number;
  readonly month: PayDays;
  readonly dates: readonly string[];
}

/**
 * The earlier pays the days belong to, oldest first: the approved runs that
 * went without the person, and the settings where there was no run at all.
 */
export async function earlierPays(
  runsOf: MonthRuns,
  settings: Settings,
  payType: Run["payType"],
  dates: readonly string[],
): Promise<readonly EarlierPay[]> {
  const approved = (
    await Promise.all(payMonthsOf(summaryOf(dates)).map(runsOf))
  )
    .flat()
    .filter(
      (run) =>
        isWholeCompany(run) &&
        isApproved(run) &&
        sharePayType(run.payType, payType),
    );
  const planned = (date: string): Omit<EarlierPay, "dates"> => {
    const parts = settings.frequency === "TWICE" ? 2 : 1;
    for (const payMonth of [date.slice(0, 7), addMonths(date.slice(0, 7), 1)])
      for (const part of parts === 2 ? ([1, 2] as const) : ([1] as const)) {
        const range = payRange(settings, payMonth, part);
        if (range.from <= date && date <= range.to)
          return {
            ...range,
            payMonth,
            part,
            parts,
            month: payRange({ ...settings, frequency: "ONCE" }, payMonth, 1),
          };
      }
    throw new Error("Every day belongs to a pay month");
  };
  const pays = new Map<string, EarlierPay & { dates: string[] }>();
  for (const date of dates) {
    const run = approved.find((one) => one.from <= date && date <= one.to);
    const pay =
      run === undefined
        ? planned(date)
        : {
            from: run.from,
            to: run.to,
            usualFrom: run.usualFrom,
            payMonth: run.payMonth,
            part: run.part,
            parts: run.parts,
            month: run.month ?? { from: run.from, to: run.to },
          };
    const key = `${pay.payMonth}:${pay.part}`;
    const known = pays.get(key);
    if (known === undefined) pays.set(key, { ...pay, dates: [date] });
    else known.dates.push(date);
  }
  return [...pays.values()];
}

/** What this run knows about the person's days, written while it calculates. */
export async function noteUnpaid(
  ctx: TenantFunctionContext,
  run: Run,
  employee: Employee,
  before: Before | null,
) {
  const known = await entriesOf(ctx, run, employee._id);
  const open = before !== null && before.dates.length > 0 && !before.here;
  for (const row of known)
    // A statement that nothing is owed stays, whatever the run is made of.
    if (row.status !== "NOTHING" && !(row.status === "HERE" && before?.here))
      await ctx.tenantDb.delete(TABLE, row._id);
  if (open)
    await ctx.tenantDb.insert(TABLE, {
      runId: run._id,
      employeeId: employee._id,
      employeeCode: employee.code,
      employeeName: employee.displayName,
      ...summaryOf(before.dates),
      status: "OPEN",
    });
}

/** Whether somebody still has to say what becomes of some days. */
export const anyDaysOpen = async (
  ctx: TenantFunctionContext,
  runId: Run["_id"],
) =>
  (
    await ctx.tenantDb
      .byIndex<UnpaidDays>(TABLE, "by_orgId_runId_status", [
        { field: "runId", value: runId },
        { field: "status", value: "OPEN" },
      ])
      .take(1)
  ).length > 0;
