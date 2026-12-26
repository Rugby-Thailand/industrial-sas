/**
 * Days somebody was paid for after their last day. An end date entered after
 * a pay was approved leaves that pay as it is, and nothing takes the money
 * back by itself, so the next run says who and how many days.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, datesInRange } from "../model/hr/calendar";
import { earnsOn, salaryOn, WHOLE_SALARY_NOTE } from "../model/hr/payrollCalc";
import { isWholeCompany, sharePayType } from "./payrollDates";
import { frozenRows, payDay, type StepReads } from "./payrollInputs";
import type { Row, Run } from "./payrollShared";
import type { Employee } from "./shared";

export type PastEnd = NonNullable<Run["paidPastEnd"]>;
/** Pays after one last day that are looked through, newest first. */
const MAX_PAYS = 50;
/** People a run names; the others are counted. */
const MAX_PEOPLE = 200;

/**
 * The last day a pay was for. Rows from before that was kept tell it by the
 * last day they noted, or by a whole month's salary; the others by nothing.
 */
function paidTo(row: Row): string | null {
  const known = row.paidTo ?? row.change?.leftOn;
  if (known !== undefined) return known;
  return row.lines.some(
    ({ code, note }) => code === "SALARY" && note.startsWith(WHOLE_SALARY_NOTE),
  )
    ? row.to
    : null;
}

/** The days after `end` a pay gave something for. */
async function daysPast(
  ctx: TenantFunctionContext,
  reads: StepReads,
  row: Row,
  end: string,
) {
  const next = addDays(end, 1);
  const from = row.from > next ? row.from : next;
  const to = paidTo(row);
  if (to === null || from > to) return 0;
  const days = new Map(
    (await frozenRows(ctx, reads, { from, to }, row.employeeId)).map((one) => [
      one.businessDate,
      payDay(one, undefined).day,
    ]),
  );
  return datesInRange(from, to).filter((date) => {
    const salary = salaryOn(row.salaries, date);
    return salary !== undefined && earnsOn(salary.payType, days.get(date));
  }).length;
}

/**
 * Adds somebody whose newest pay went past their last day. Only the run right
 * after that pay says so: the one after it has a pay between that did not.
 */
export async function addPastEnd(
  ctx: TenantFunctionContext,
  run: Run,
  reads: StepReads,
  found: PastEnd,
  employee: Employee,
) {
  const { employmentEndDate: end } = employee;
  if (end === undefined || end >= run.from || !isWholeCompany(run)) return;
  // The step may be one this calculation goes through again.
  if (found.people.some((one) => one.employeeId === employee._id)) return;
  const pays = (
    await ctx.tenantDb
      .byIndex<Row>(
        "hrPayrollRows",
        "by_orgId_employeeId_posted_to",
        [
          { field: "employeeId", value: employee._id },
          { field: "posted", value: true },
        ],
        { field: "to", lower: { value: end, inclusive: false } },
      )
      .take(MAX_PAYS, "desc")
  ).filter((row) => row.kind === "REGULAR" && row.runId !== run._id);
  const [newest] = pays;
  if (newest === undefined || newest.to < addDays(run.from, -1)) return;
  const payType = salaryOn(newest.salaries, newest.to)?.payType ?? "ALL";
  if (!sharePayType(payType, run.payType)) return;
  const counts = [];
  for (const row of pays) counts.push(await daysPast(ctx, reads, row, end));
  if (counts[0] === 0) return;
  if (found.people.length >= MAX_PEOPLE) {
    found.more += 1;
    return;
  }
  found.people.push({
    employeeId: employee._id,
    code: employee.code,
    name: employee.displayName,
    days: counts.reduce((sum, days) => sum + days, 0),
  });
}
