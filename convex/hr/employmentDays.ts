/** What the recorded days outside somebody's job still say about them. */
import { TENANT_INDEX_MAX_PAGE_SIZE } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { hasCapturedPlan, type AttendanceDay, type Employee } from "./shared";

/**
 * Whether a recorded day has work in it that somebody must be paid for: a time,
 * a decision that they worked, or a time fix that still waits. A day marked
 * absent, a day off or cancelled leave says nothing once they had left.
 */
export const holdsWork = (
  day: Pick<
    AttendanceDay,
    "clockInAt" | "clockOutAt" | "pendingCorrectionId" | "certification"
  >,
): boolean =>
  day.clockInAt !== undefined ||
  day.clockOutAt !== undefined ||
  day.pendingCorrectionId !== undefined ||
  day.certification?.disposition === "WORKED";

/** The same, for a day whose plan was kept on this side of the clock. */
export const holdsCapturedWork = (day: AttendanceDay, offset: number) =>
  hasCapturedPlan(day, offset) && holdsWork(day);

/** Reads of 100 days each; more days than that outside a job are refused. */
const MAX_OUTSIDE_READS = 5;

/**
 * Find a recorded day that a narrower employment window would remove from
 * payroll, or leave that is still booked for one.
 */
export async function excludedAttendance(
  ctx: TenantFunctionContext,
  employee: Employee,
  start: string,
  end?: string,
): Promise<{
  readonly code: "EMPLOYMENT_EXCLUDES_ATTENDANCE" | "EMPLOYMENT_EXCLUDES_LEAVE";
  readonly field: "employmentStartDate" | "employmentEndDate";
} | null> {
  const outside = async (bound: "upper" | "lower", date: string) => {
    let leave = false;
    let after = bound === "lower" ? date : undefined;
    for (let read = 0; read < MAX_OUTSIDE_READS; read += 1) {
      const days = await ctx.tenantDb
        .byIndex<AttendanceDay>(
          "hrAttendanceDays",
          "by_orgId_employeeId_businessDate",
          [{ field: "employeeId", value: employee._id }],
          {
            field: "businessDate",
            ...(after === undefined
              ? {}
              : { lower: { value: after, inclusive: false } }),
            ...(bound === "upper"
              ? { upper: { value: date, inclusive: false } }
              : {}),
          },
        )
        .take(TENANT_INDEX_MAX_PAGE_SIZE);
      if (days.some(holdsWork)) return "EMPLOYMENT_EXCLUDES_ATTENDANCE";
      leave ||= days.some((day) => day.approvedLeaveRequestId !== undefined);
      if (days.length < TENANT_INDEX_MAX_PAGE_SIZE)
        return leave ? "EMPLOYMENT_EXCLUDES_LEAVE" : null;
      after = days.at(-1)!.businessDate;
    }
    return "EMPLOYMENT_EXCLUDES_ATTENDANCE";
  };
  if (start > employee.employmentStartDate) {
    const code = await outside("upper", start);
    if (code) return { code, field: "employmentStartDate" };
  }
  if (
    end &&
    (!employee.employmentEndDate || end < employee.employmentEndDate)
  ) {
    const code = await outside("lower", end);
    if (code) return { code, field: "employmentEndDate" };
  }
  return null;
}
