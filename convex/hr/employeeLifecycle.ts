/**
 * One lifecycle change of one employee. HR records it directly, and the
 * daily job applies changes HR planned ahead; both use these rules.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  planLifecycleTransition,
  type LifecycleCommand,
} from "../model/hr/lifecycle";
import { isEmployedOn, openDayDeadline } from "../model/hr/schedule";
import { validateEmployeeOrgReferences } from "./org";
import {
  closingPeriodAt,
  employmentDateBounds,
  employmentOf,
  excludedAttendanceField,
  fail,
  openDays,
  orgClock,
  planFromStored,
  type AuditChange,
  type Employee,
  type Refusal,
} from "./shared";

export interface LifecycleChange {
  readonly kind: "CONFIRM_PROBATION" | "OFFBOARD" | "REINSTATE";
  readonly effectiveDate: string;
  readonly separationType?: "RESIGNATION" | "TERMINATION" | undefined;
  readonly reason?: string | undefined;
}

export async function planLifecycleChange(
  ctx: TenantFunctionContext,
  employee: Employee,
  args: LifecycleChange,
): Promise<
  Refusal | { readonly write: () => Promise<readonly AuditChange[]> }
> {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  let command: LifecycleCommand;
  if (args.kind === "CONFIRM_PROBATION")
    command = { kind: args.kind, effectiveDate: args.effectiveDate };
  else if (args.kind === "OFFBOARD") {
    if (args.separationType === undefined)
      return fail("LIFECYCLE_TYPE_REQUIRED", "separationType");
    command = {
      kind: args.kind,
      separationType: args.separationType,
      lastWorkingDate: args.effectiveDate,
      reason: args.reason ?? "",
    };
  } else
    command = {
      kind: args.kind,
      effectiveDate: args.effectiveDate,
      reason: args.reason ?? "",
    };
  const bounds = await employmentDateBounds(ctx, employee);
  const plan = planLifecycleTransition(
    employee,
    command,
    clock.today,
    bounds.last,
  );
  if (!plan.ok) {
    const field =
      plan.error.field === "lastWorkingDate"
        ? "effectiveDate"
        : plan.error.field;
    return fail(plan.error.code, field);
  }
  if (args.kind === "REINSTATE") {
    const invalidOrg = await validateEmployeeOrgReferences(
      ctx,
      { ...employee, status: "ACTIVE" },
      employee,
    );
    if (invalidOrg) return invalidOrg;
  }
  if (args.kind === "OFFBOARD") {
    // Match selfState's retained-open-day clock-out window exactly. The
    // employee must be allowed to finish it before becoming INACTIVE.
    const opens = await openDays(ctx, employee._id);
    if (
      opens.some(
        (day) =>
          day.clockInAt !== undefined &&
          isEmployedOn(employmentOf(employee), day.businessDate) &&
          clock.now < openDayDeadline(planFromStored(day.plan), day.clockInAt),
      )
    )
      return fail("LIFECYCLE_OPEN_SHIFT", "effectiveDate");
    if (
      await excludedAttendanceField(
        ctx,
        employee,
        employee.employmentStartDate,
        args.effectiveDate,
      )
    )
      return fail("EMPLOYMENT_EXCLUDES_ATTENDANCE", "effectiveDate");
  }
  // A staged close reads its site's employees from one snapshot; no
  // lifecycle change may land until it publishes or cancels.
  if ((await closingPeriodAt(ctx, employee.warehouseId)) !== null)
    return fail("HR_PERIOD_CLOSING", "effectiveDate");
  return {
    write: async () => {
      const { patch, event } = plan.value;
      const now = Date.now();
      const actor = ctx.tenant.actor._id;
      const version = employee.version + 1;
      await ctx.tenantDb.patch("hrEmployees", employee._id, {
        ...(patch.status === undefined ? {} : { status: patch.status }),
        ...(patch.employmentIntervals === undefined
          ? {}
          : { employmentIntervals: patch.employmentIntervals }),
        ...(patch.probationConfirmedDate === undefined
          ? {}
          : { probationConfirmedDate: patch.probationConfirmedDate }),
        ...(patch.employmentEndDate === undefined
          ? {}
          : { employmentEndDate: patch.employmentEndDate ?? undefined }),
        ...(patch.separation === undefined
          ? {}
          : { separation: patch.separation ?? undefined }),
        version,
        updatedAt: now,
        updatedByUserId: actor,
      });
      await ctx.tenantDb.insert("hrEmploymentEvents", {
        employeeId: employee._id,
        warehouseId: employee.warehouseId,
        type: event.type,
        effectiveDate: event.effectiveDate,
        ...(event.reason === undefined ? {} : { reason: event.reason }),
        fromState: event.fromState,
        toState: event.toState,
        employeeVersion: version,
        recordedAt: now,
        recordedByUserId: actor,
      });
      return [{ field: "lifecycle", from: event.fromState, to: event.toState }];
    },
  };
}
