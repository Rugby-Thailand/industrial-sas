/**
 * Employment changes planned for a later date: transfers and promotions,
 * probation, leaving and returning. `peopleJobs` applies the due ones under
 * the same rules as a change recorded by hand.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { addDays, inclusiveDayCount, isIsoDate } from "../model/hr/calendar";
import { normalizeReason } from "../model/hr/employee";
import { planLifecycleChange } from "./employeeLifecycle";
import { scopedEmployee } from "./employeeProfile";
import {
  employeeSaveOf,
  planEmployeeSave,
  type EmployeeSave,
} from "./employeeSave";
import { plannedChangeValidator } from "./schema/people";
import {
  definedFields,
  fail,
  holds,
  hrCommand,
  orgClock,
  type AuditChange,
  type Employee,
  type Refusal,
} from "./shared";

const MAX_PLANNED = 20;
const MAX_DAYS_AHEAD = 366;
export type LifecycleSchedule = Doc<"hrLifecycleSchedules">;
type Change = LifecycleSchedule["change"];

const assignmentOf = (
  change: Extract<Change, { kind: "ASSIGNMENT" }>,
): Partial<EmployeeSave> => {
  const { kind: _kind, ...fields } = change;
  void _kind;
  return definedFields(fields);
};

/** Check one planned change as of now; nothing is written until `write`. */
export async function planScheduledChange(
  ctx: TenantFunctionContext,
  employee: Employee,
  change: Change,
  effectiveDate: string,
): Promise<
  Refusal | { readonly write: () => Promise<readonly AuditChange[]> }
> {
  if (change.kind === "ASSIGNMENT") {
    const plan = await planEmployeeSave(
      ctx,
      employeeSaveOf(employee, assignmentOf(change)),
    );
    return "write" in plan
      ? { write: async () => (await plan.write()).changes }
      : plan;
  }
  return await planLifecycleChange(ctx, employee, { ...change, effectiveDate });
}

export const list = queryWithOrg({
  args: {
    status: v.optional(
      v.union(
        v.literal("SCHEDULED"),
        v.literal("APPLIED"),
        v.literal("FAILED"),
        v.literal("CANCELLED"),
      ),
    ),
    cursor: v.optional(v.string()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleRead,
  target: { table: "hrLifecycleSchedules" },
  handler: async (ctx, args) => {
    const page = await ctx.tenantDb
      .byIndex<LifecycleSchedule>(
        "hrLifecycleSchedules",
        "by_orgId_status_dueDate",
        [{ field: "status", value: args.status ?? "SCHEDULED" }],
      )
      .page({ limit: 50, ...(args.cursor ? { cursor: args.cursor } : {}) });
    const items = [];
    // As in `employeeLifecycle`: the reason only for those who manage people.
    const reasons = await holds(ctx, HR_PERMISSION.peopleManage);
    for (const row of page.page) {
      const employee = await scopedEmployee(ctx, row.employeeId);
      if (employee === null) continue;
      items.push({
        id: row._id,
        employeeId: employee._id,
        employeeCode: employee.code,
        employeeName: employee.displayName,
        change:
          reasons || !("reason" in row.change)
            ? row.change
            : { ...row.change, reason: undefined },
        effectiveDate: row.effectiveDate,
        dueDate: row.dueDate,
        status: row.status,
        errorCode: row.errorCode,
        appliedAt: row.appliedAt,
        version: row.version,
      });
    }
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

export const plan = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    change: plannedChangeValidator,
    /** For OFFBOARD the last working day. */
    effectiveDate: v.string(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrLifecycleSchedules" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.lifecycleSchedule.plan",
      requestId: args.requestId,
      payload: args,
      table: "hrLifecycleSchedules",
      run: async () => {
        const employee = await scopedEmployee(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const clock = orgClock(ctx);
        if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
        const { change, effectiveDate } = args;
        if (!isIsoDate(effectiveDate))
          return fail("DATE_INVALID", "effectiveDate");
        const dueDate =
          change.kind === "OFFBOARD"
            ? addDays(effectiveDate, 1)
            : effectiveDate;
        // Past and present changes are recorded directly.
        if (dueDate <= clock.today)
          return fail("CHANGE_NOT_FUTURE", "effectiveDate");
        if (inclusiveDayCount(clock.today, dueDate) > MAX_DAYS_AHEAD)
          return fail("DATE_TOO_FAR", "effectiveDate");
        if ("reason" in change && normalizeReason(change.reason) === null)
          return fail("REASON_REQUIRED", "reason");
        const planned = (
          await ctx.tenantDb
            .byIndex<LifecycleSchedule>(
              "hrLifecycleSchedules",
              "by_orgId_employeeId_dueDate",
              [{ field: "employeeId", value: employee._id }],
              {
                field: "dueDate",
                lower: { value: clock.today, inclusive: true },
              },
            )
            .all(1000)
        ).filter((row) => row.status === "SCHEDULED");
        if (planned.length >= MAX_PLANNED) return fail("LIMIT_EXCEEDED");
        if (
          planned.some(
            (row) =>
              row.change.kind === change.kind &&
              (change.kind !== "ASSIGNMENT" ||
                row.effectiveDate === effectiveDate),
          )
        )
          return fail("CHANGE_ALREADY_PLANNED", "effectiveDate");
        if (change.kind === "ASSIGNMENT") {
          if (Object.keys(assignmentOf(change)).length === 0)
            return fail("CHANGE_EMPTY", "change");
          const checked = await planScheduledChange(
            ctx,
            employee,
            change,
            effectiveDate,
          );
          if (!("write" in checked)) return checked;
        }
        const id = await ctx.tenantDb.insert("hrLifecycleSchedules", {
          employeeId: employee._id,
          warehouseId: employee.warehouseId,
          change,
          effectiveDate,
          dueDate,
          status: "SCHEDULED",
          version: 1,
          createdAt: clock.now,
          createdByUserId: ctx.tenant.actor._id,
          updatedAt: clock.now,
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: id, warehouseId: employee.warehouseId };
      },
    }),
});

export const cancel = mutationWithOrg({
  args: {
    requestId: v.string(),
    scheduleId: v.id("hrLifecycleSchedules"),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.peopleManage,
  target: { table: "hrLifecycleSchedules", id: (args) => args.scheduleId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.lifecycleSchedule.cancel",
      requestId: args.requestId,
      payload: args,
      table: "hrLifecycleSchedules",
      run: async () => {
        const row = await ctx.tenantDb.get<LifecycleSchedule>(
          "hrLifecycleSchedules",
          args.scheduleId,
        );
        if (
          row === null ||
          (await scopedEmployee(ctx, row.employeeId)) === null
        )
          return fail("NOT_FOUND", "scheduleId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (row.status !== "SCHEDULED") return fail("CHANGE_NOT_SCHEDULED");
        await ctx.tenantDb.patch("hrLifecycleSchedules", row._id, {
          status: "CANCELLED",
          version: row.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});
