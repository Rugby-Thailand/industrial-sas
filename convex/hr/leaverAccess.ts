/**
 * Turning off HR for people who have left. Only the HR employee and
 * supervisor grants go; the sign-in account, the membership, every other HR or
 * payroll role and custom roles stay for an access administrator to decide on.
 */
import type { Doc } from "../_generated/dataModel";
import { deleteMemberRole } from "../authorization";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays } from "../model/hr/calendar";
import type { Employee } from "./shared";

const HR_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const;

/**
 * Whether a leaver's grace period for reading HR is over. Only a leaver
 * offboarded through HR counts (a rehire clears `separation`), and only one
 * whose last working day is on or after the date HR turned this on, so
 * people who left before then, and records that merely carry an end date,
 * keep their access.
 */
export const accessEnded = (
  employee: Employee,
  today: string,
  policy: { readonly leaverAccessDays: number; readonly from: string },
) => {
  const last = employee.separation?.lastWorkingDate;
  return (
    last !== undefined &&
    last >= policy.from &&
    addDays(last, policy.leaverAccessDays) < today
  );
};

/**
 * Remove the person's HR employee and supervisor roles and answer which ones
 * went. Organization and HR administrators keep their roles, which only the
 * organization's own access screens may change.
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
