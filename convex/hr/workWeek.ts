/**
 * On which weekdays people work, read from their schedules: a holiday moves to
 * another day only where nobody would have worked on its own.
 */
import type { Doc } from "../_generated/dataModel";
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isoWeekday, type IsoDate } from "../model/hr/calendar";
import {
  keepsLabourDay,
  labourDay,
  UNKNOWN_WEEK,
  type WorkWeek,
} from "../model/hr/thaiHolidays";
import { siteEmployeesInRange } from "./shared";

/** Employee records read for one answer, over all its workplaces. */
const MAX_ROWS = 2000;

/**
 * The working week of everybody employed there between `from` and `to`. The
 * dated shifts of `rosterDates` count where the weekly schedules leave a day
 * free. Somebody without a weekly schedule, or more than may be read, makes it
 * incomplete.
 */
export async function workWeek(
  ctx: TenantFunctionContext,
  input: {
    readonly warehouseIds: readonly string[];
    readonly from: IsoDate;
    readonly to: IsoDate;
    readonly today: IsoDate;
    readonly rosterDates: readonly IsoDate[];
  },
): Promise<WorkWeek> {
  const { from, to, today } = input;
  const people = [0, 0, 0, 0, 0, 0, 0];
  const budget = { remaining: MAX_ROWS };
  let complete = true;
  for (const site of input.warehouseIds) {
    const employees = await siteEmployeesInRange(
      ctx,
      site,
      from,
      to,
      MAX_ROWS,
      budget,
    );
    if (employees === null) return UNKNOWN_WEEK;
    for (const { status, schedule } of employees) {
      // Somebody who left counts only for the time before today.
      if (status !== "ACTIVE" && from >= today) continue;
      if (schedule === undefined) complete = false;
      // Sunday is 0 or 7 in a schedule.
      else for (const day of schedule.workDays) people[(day + 6) % 7]! += 1;
    }
  }
  const free = input.rosterDates.filter(
    (date) => people[isoWeekday(date) - 1] === 0,
  );
  const shifts = new Map<number, Set<string>>();
  for (const site of input.warehouseIds)
    for (const date of free) {
      const rows = await ctx.tenantDb
        .byIndex<Doc<"hrRosterAssignments">>(
          "hrRosterAssignments",
          "by_orgId_warehouseId_businessDate",
          [
            { field: "warehouseId", value: site },
            { field: "businessDate", value: date },
          ],
        )
        .take(TENANT_INDEX_MAX_PAGE_SIZE);
      const working = rows.filter((row) => row.kind === "SHIFT");
      if (working.length === 0) {
        if (rows.length === TENANT_INDEX_MAX_PAGE_SIZE) complete = false;
        continue;
      }
      const day = isoWeekday(date) - 1;
      const who = shifts.get(day) ?? new Set<string>();
      for (const row of working) who.add(row.employeeId);
      shifts.set(day, who);
    }
  for (const [day, who] of shifts) people[day] = who.size;
  return { complete, people };
}

/** Whether this workplace's holidays of a year keep Labour Day. */
export async function siteKeepsLabourDay(
  ctx: TenantFunctionContext,
  warehouseId: string,
  dates: ReadonlySet<IsoDate>,
  year: string,
  today: IsoDate,
): Promise<boolean> {
  const day = labourDay(year);
  return (
    dates.has(day) ||
    keepsLabourDay(
      dates,
      year,
      await workWeek(ctx, {
        warehouseIds: [warehouseId],
        from: day,
        to: day,
        today,
        rosterDates: [day],
      }),
    )
  );
}
