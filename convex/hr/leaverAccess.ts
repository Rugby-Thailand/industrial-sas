/**
 * Turning off HR for people who have left. Only the HR role grants go; the
 * sign-in account, the membership and other features are not HR's to remove.
 */
import type { Doc } from "../_generated/dataModel";
import { deleteMemberRole } from "../authorization";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays } from "../model/hr/calendar";
import type { Employee } from "./shared";

const HR_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR", "HR_ADMIN"] as const;

/** The last working day of someone with no employment now or ahead. */
export function lastWorkingDay(
  employee: Employee,
  today: string,
): string | null {
  const end =
    employee.separation?.lastWorkingDate ??
    (employee.employmentIntervals === undefined
      ? employee.employmentEndDate
      : employee.employmentIntervals.at(-1)?.endDate);
  return end !== undefined && end < today ? end : null;
}
/** Whether a leaver's grace period for reading HR is over. */
export const accessEnded = (
  employee: Employee,
  today: string,
  graceDays: number,
) => {
  const last = lastWorkingDay(employee, today);
  return last !== null && addDays(last, graceDays) < today;
};

/**
 * Remove the person's HR roles and answer which ones went. An organization
 * administrator keeps HR through that role, which only the organization's
 * own access screens may change.
 */
export async function revokeHrAccess(
  ctx: Pick<TenantFunctionContext, "tenantDb" | "members" | "scheduler">,
  employee: Employee,
): Promise<readonly string[]> {
  if (employee.userId === undefined) return [];
  const member = await ctx.members.get(employee.userId);
  if (member === null) return [];
  const removed: string[] = [];
  for (const key of HR_ROLES) {
    const role = await ctx.tenantDb
      .byIndex<Doc<"roles">>("roles", "by_orgId_key", [
        { field: "key", value: key },
      ])
      .unique();
    if (role === null) continue;
    const grant = await ctx.tenantDb
      .byIndex<Doc<"membershipRoles">>(
        "membershipRoles",
        "by_orgId_membershipId_roleId",
        [
          { field: "membershipId", value: member.membershipId },
          { field: "roleId", value: role._id },
        ],
      )
      .unique();
    if (grant === null) continue;
    await deleteMemberRole(ctx.tenantDb, grant, ctx.scheduler);
    removed.push(key);
  }
  return removed;
}
