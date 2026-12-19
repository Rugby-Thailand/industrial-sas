/**
 * Roster changes an approved request makes. They follow the roster
 * command's own rules: a recorded day, a frozen plan, a leave claim or a
 * closed or closing period refuses the change, and so does undoing it.
 */
import type { Doc } from "../../_generated/dataModel";
import type { TenantFunctionContext } from "../../lib/tenantFunctions";
import { rosterCellEligible } from "../roster";
import {
  dayOf,
  employeeRosterRowsInRange,
  fail,
  hasCapturedPlan,
  hasFrozenPlan,
  periodLockCode,
  type Employee,
  type Refusal,
  type RosterRow,
} from "../shared";
import type { HrRequest } from "./types";

export type RosterTarget = Pick<RosterRow, "kind" | "shift">;
export interface RosterCell {
  readonly employee: Employee;
  readonly date: string;
  readonly target: RosterTarget;
}
type Undo = NonNullable<HrRequest["rosterUndo"]>;

/** Why this employee date's plan may not change now, or null. */
export async function planLock(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: string,
  offset: number,
): Promise<string | null> {
  const eligible = rosterCellEligible(employee, employee.warehouseId, date);
  if (eligible !== "OK") return eligible;
  const [period, frozen, day, claim] = await Promise.all([
    periodLockCode(ctx, employee.warehouseId, date),
    hasFrozenPlan(ctx, employee._id, date),
    dayOf(ctx, employee._id, date),
    ctx.tenantDb
      .byIndex<Doc<"hrLeaveDayClaims">>(
        "hrLeaveDayClaims",
        "by_orgId_employeeId_businessDate",
        [
          { field: "employeeId", value: employee._id },
          { field: "businessDate", value: date },
        ],
      )
      .unique(),
  ]);
  if (period !== null) return period;
  if (frozen) return "ROSTER_DAY_FROZEN";
  if (claim !== null) return "ROSTER_DAY_LEAVE_CLAIMED";
  return day !== null && hasCapturedPlan(day, offset)
    ? "ROSTER_DAY_RECORDED"
    : null;
}

async function cellRow(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: string,
) {
  return (
    (await employeeRosterRowsInRange(ctx, employeeId, date, date)).get(date) ??
    null
  );
}

async function writeCell(
  ctx: TenantFunctionContext,
  employee: Employee,
  date: string,
  row: RosterRow | null,
  target: RosterTarget,
  requestId?: HrRequest["_id"],
): Promise<number> {
  const now = Date.now();
  const fields = {
    warehouseId: employee.warehouseId,
    employeeId: employee._id,
    businessDate: date,
    kind: target.kind,
    ...(target.shift === undefined ? {} : { shift: target.shift }),
    revision: (row?.revision ?? 0) + 1,
    // The whole row is replaced, so an undo drops the stamp.
    ...(requestId === undefined ? {} : { requestId }),
    createdAt: row?.createdAt ?? now,
    updatedAt: now,
    updatedByUserId: ctx.tenant.actor._id,
  };
  if (row === null) await ctx.tenantDb.insert("hrRosterAssignments", fields);
  else await ctx.tenantDb.replace("hrRosterAssignments", row._id, fields);
  return fields.revision;
}

/** Write every cell, or refuse without writing any. */
export async function applyRoster(
  ctx: TenantFunctionContext,
  request: HrRequest,
  cells: readonly RosterCell[],
  offset: number,
): Promise<Refusal | null> {
  const rows = [];
  for (const cell of cells) {
    const locked = await planLock(ctx, cell.employee, cell.date, offset);
    if (locked !== null) return fail(locked, "details");
    rows.push(await cellRow(ctx, cell.employee._id, cell.date));
  }
  const undo: Undo = [];
  for (const [index, { employee, date, target }] of cells.entries()) {
    const row = rows[index]!;
    // A row kept from an earlier site never applied here.
    const before =
      row !== null && row.warehouseId === employee.warehouseId ? row : null;
    undo.push({
      employeeId: employee._id,
      date,
      revision: await writeCell(ctx, employee, date, row, target, request._id),
      kind: before?.kind ?? "CLEARED",
      ...(before?.shift === undefined ? {} : { shift: before.shift }),
    });
  }
  await ctx.tenantDb.patch("hrRequests", request._id, { rosterUndo: undo });
  return null;
}

/** Put back what the request replaced, unless anyone changed it since. */
export async function undoRoster(
  ctx: TenantFunctionContext,
  request: HrRequest,
  offset: number,
): Promise<Refusal | null> {
  const ready = [];
  for (const cell of request.rosterUndo ?? []) {
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      cell.employeeId,
    );
    if (employee === null) return fail("NOT_FOUND");
    const locked = await planLock(ctx, employee, cell.date, offset);
    if (locked !== null) return fail(locked);
    const row = await cellRow(ctx, employee._id, cell.date);
    if (row?.revision !== cell.revision) return fail("ROSTER_STALE");
    ready.push({ employee, cell, row });
  }
  for (const { employee, cell, row } of ready)
    await writeCell(ctx, employee, cell.date, row, cell);
  return null;
}
