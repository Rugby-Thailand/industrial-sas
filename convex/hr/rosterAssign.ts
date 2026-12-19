/**
 * Writing dated roster cells: who may be rostered on a date, what locks the
 * date, and one all-or-nothing (or skip-the-locked) write of many cells.
 */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { compareDates, type IsoDate } from "../model/hr/calendar";
import { isEmployedOn } from "../model/hr/schedule";
import type { RosterRow } from "./plans";
import {
  employeeRosterRowsInRange,
  employmentOf,
  fail,
  hasCapturedPlan,
  hasFrozenPlan,
  orgClock,
  sitePeriods,
  type Employee,
  type Refusal,
} from "./shared";

export type RosterTarget = Pick<RosterRow, "kind" | "shift">;

/**
 * Whether a roster cell may be assigned at all for this employee and date.
 *
 * Employee-eligibility seam: today this is the employee's own site, ACTIVE
 * status and `isEmployedOn(employmentOf(employee), date)`. The separate
 * hardening lane adds optional intervals to that shared employment value;
 * its gap-aware predicate must be retained at combined integration. Do not
 * rebuild eligibility from just start/end dates here or in livePlan.
 */
export function rosterCellEligible(
  employee: Employee,
  warehouseId: string,
  date: IsoDate,
): "OK" | "EMPLOYEE_SITE_MISMATCH" | "EMPLOYEE_INACTIVE" | "NOT_EMPLOYED" {
  if (employee.warehouseId !== warehouseId) return "EMPLOYEE_SITE_MISMATCH";
  if (employee.status !== "ACTIVE") return "EMPLOYEE_INACTIVE";
  if (!isEmployedOn(employmentOf(employee), date)) return "NOT_EMPLOYED";
  return "OK";
}

/** A closed or closing (staged-close snapshot) period covering this date. */
export const frozenCovering = (
  periods: readonly Doc<"hrPeriods">[],
  date: IsoDate,
): Doc<"hrPeriods"> | undefined =>
  periods.find(
    (period) =>
      period.status !== "DRAFT" &&
      compareDates(period.startDate, date) <= 0 &&
      compareDates(date, period.endDate) <= 0,
  );

/**
 * Dates of one employee in `[from, to]` claimed by an active leave request
 * (pending, approved or awaiting cancellation). A pending request captured
 * each date's plan at submission and approval writes that plan, so the
 * roster must not change it underneath; one bounded range read per employee.
 */
export async function leaveClaimedDates(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  bound: number,
): Promise<ReadonlySet<string>> {
  const claims = await ctx.tenantDb
    .byIndex<Doc<"hrLeaveDayClaims">>(
      "hrLeaveDayClaims",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: from, inclusive: true },
        upper: { value: to, inclusive: true },
      },
    )
    .all(bound);
  return new Set(claims.map((claim) => claim.businessDate));
}

export interface CellInput {
  readonly employeeId: string;
  readonly date: IsoDate;
  /** The revision the editor saw; absent when the caller has no grid. */
  readonly expectedRevision?: number;
  readonly target: RosterTarget;
}
interface WrittenCell {
  readonly row: RosterRow | null;
  readonly cell: CellInput;
}
const LOCKS = new Set([
  "ROSTER_DAY_RECORDED",
  "HR_PERIOD_CLOSING",
  "PERIOD_CLOSED",
  "ROSTER_DAY_FROZEN",
  "ROSTER_DAY_LEAVE_CLAIMED",
  "ROSTER_NOT_EMPLOYED",
]);

/** Everything the checks of one employee's cells need, read once. */
async function employeeFacts(
  ctx: TenantFunctionContext,
  employeeId: string,
  dates: readonly IsoDate[],
  offset: number | undefined,
) {
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const rows = await employeeRosterRowsInRange(ctx, employeeId, first, last);
  const days = await ctx.tenantDb
    .byIndex<Doc<"hrAttendanceDays">>(
      "hrAttendanceDays",
      "by_orgId_employeeId_businessDate",
      [{ field: "employeeId", value: employeeId }],
      {
        field: "businessDate",
        lower: { value: first, inclusive: true },
        upper: { value: last, inclusive: true },
      },
    )
    .all(dates.length * 2);
  return {
    rows,
    recorded: new Set(
      days
        .filter((day) => hasCapturedPlan(day, offset))
        .map((day) => day.businessDate),
    ),
    claimed: await leaveClaimedDates(
      ctx,
      employeeId,
      first,
      last,
      dates.length * 2,
    ),
  };
}

/**
 * Check every cell, then write them. `skipLocked` leaves out dates that may
 * not change instead of refusing the command. `dates` is the ordered run
 * that holds every cell.
 */
export async function assignCells(
  ctx: TenantFunctionContext,
  input: {
    readonly siteId: Doc<"warehouses">["_id"];
    readonly dates: readonly IsoDate[];
    readonly cells: readonly CellInput[];
    readonly skipLocked?: boolean;
  },
): Promise<
  | Refusal
  | {
      readonly firstId: string;
      readonly cells: readonly WrittenCell[];
      readonly skipped: readonly (Pick<CellInput, "employeeId" | "date"> & {
        readonly code: string;
      })[];
    }
> {
  const { siteId, dates } = input;
  const periods = await sitePeriods(ctx, siteId);
  const employees = new Map<string, Employee | null>();
  const facts = new Map<string, Awaited<ReturnType<typeof employeeFacts>>>();
  const offset = orgClock(ctx)?.offset;
  const plans: WrittenCell[] = [];
  const skipped: { employeeId: string; date: string; code: string }[] = [];

  const lockOf = async (
    employee: Employee,
    date: IsoDate,
  ): Promise<readonly [code: string, field: string] | null> => {
    const eligibility = rosterCellEligible(employee, siteId, date);
    if (eligibility !== "OK")
      return [
        eligibility === "EMPLOYEE_INACTIVE"
          ? "EMPLOYEE_INACTIVE"
          : "ROSTER_NOT_EMPLOYED",
        "employeeId",
      ];
    // At most 50 bounded reads per table, rather than one indexed read per
    // cell. Employee/date revisions remain global across site moves;
    // recorded attendance also follows the employee.
    if (!facts.has(employee._id))
      facts.set(
        employee._id,
        await employeeFacts(ctx, employee._id, dates, offset),
      );
    const { recorded, claimed } = facts.get(employee._id)!;
    if (recorded.has(date)) return ["ROSTER_DAY_RECORDED", "cells"];
    const frozen = frozenCovering(periods, date);
    if (frozen !== undefined)
      return [
        frozen.status === "CLOSING" ? "HR_PERIOD_CLOSING" : "PERIOD_CLOSED",
        "cells",
      ];
    if (await hasFrozenPlan(ctx, employee._id, date))
      return ["ROSTER_DAY_FROZEN", "cells"];
    // A pending request's captured plan would otherwise be written back over
    // this change on approval (and the day consumed).
    return claimed.has(date) ? ["ROSTER_DAY_LEAVE_CLAIMED", "cells"] : null;
  };

  // Validate everything first: a refusal must leave no partial write.
  for (const cell of input.cells) {
    const reason = `${cell.employeeId}:${cell.date}`;
    if (!employees.has(cell.employeeId))
      employees.set(
        cell.employeeId,
        await ctx.tenantDb.get<Employee>("hrEmployees", cell.employeeId),
      );
    const employee = employees.get(cell.employeeId) ?? null;
    if (employee === null || employee.warehouseId !== siteId)
      return fail("NOT_FOUND", "employeeId", reason);
    const lock = await lockOf(employee, cell.date);
    if (lock !== null) {
      if (input.skipLocked !== true || !LOCKS.has(lock[0]))
        return fail(lock[0], lock[1], reason);
      skipped.push({
        employeeId: cell.employeeId,
        date: cell.date,
        code: lock[0],
      });
      continue;
    }
    const row = facts.get(employee._id)!.rows.get(cell.date) ?? null;
    if (
      cell.expectedRevision !== undefined &&
      (row?.revision ?? 0) !== cell.expectedRevision
    )
      return fail("ROSTER_STALE", "cells", reason);
    plans.push({ row, cell });
  }
  if (plans.length === 0) return fail("ROSTER_NOTHING_TO_ASSIGN", "cells");

  const now = Date.now();
  const actor = ctx.tenant.actor._id;
  let firstId: string | null = null;
  for (const { row, cell } of plans) {
    const { kind, shift } = cell.target;
    let id: string;
    if (row === null) {
      id = await ctx.tenantDb.insert("hrRosterAssignments", {
        warehouseId: siteId,
        employeeId: cell.employeeId as Employee["_id"],
        businessDate: cell.date,
        kind,
        ...(shift === undefined ? {} : { shift }),
        revision: 1,
        createdAt: now,
        updatedAt: now,
        updatedByUserId: actor,
      });
    } else {
      id = row._id;
      await ctx.tenantDb.patch("hrRosterAssignments", row._id, {
        warehouseId: siteId,
        kind,
        shift,
        revision: row.revision + 1,
        updatedAt: now,
        updatedByUserId: actor,
      });
    }
    firstId ??= id;
  }
  return { firstId: firstId!, cells: plans, skipped };
}

/** The audit trail names the first cells of a large change. */
export const cellChanges = (cells: readonly WrittenCell[]) =>
  cells.slice(0, 30).map(({ row, cell }) => ({
    field: `${cell.employeeId}:${cell.date}`,
    ...(row === null ? {} : { from: row.kind }),
    to: cell.target.kind,
  }));
