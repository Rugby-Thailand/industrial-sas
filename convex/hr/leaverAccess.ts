/**
 * Turning off HR for people who have left. Only the HR employee and
 * supervisor grants go; the sign-in account, the membership, every other HR or
 * payroll role and custom roles stay for an access administrator to decide on.
 */
import type { Doc } from "../_generated/dataModel";
import { deleteMemberRole } from "../authorization";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays } from "../model/hr/calendar";
import { endsByItself, type LeaverPolicy } from "../model/hr/lifecycle";
import { DEFAULT_PEOPLE_POLICY, policyRow } from "./peoplePolicy";
import type { Employee } from "./shared";

export const HR_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const;
export type HrRole = (typeof HR_ROLES)[number];

type AccessContext = Pick<
  TenantFunctionContext,
  "tenantDb" | "members" | "scheduler" | "requestId"
>;

/** Take the HR roles of a leaver whose days are over; safe to repeat. */
export async function endAccessWhenDue(
  ctx: AccessContext,
  employee: Employee,
  today: string,
  policy: LeaverPolicy | null,
) {
  const { separation } = employee;
  if (
    separation !== undefined &&
    endsByItself(separation, policy) &&
    addDays(
      separation.lastWorkingDate,
      (policy ?? DEFAULT_PEOPLE_POLICY).leaverAccessDays,
    ) < today
  )
    await endAccess(ctx, employee);
}

/** The same for one leaving just saved. */
export const endAccessOf = async (
  ctx: AccessContext,
  employee: Employee | null,
  today: string,
) => {
  if (employee !== null)
    await endAccessWhenDue(ctx, employee, today, await policyRow(ctx));
};

/** Take the HR roles now, keep a line about it and answer which went. */
export async function endAccess(
  ctx: AccessContext,
  employee: Employee,
): Promise<readonly HrRole[]> {
  const removed = await revokeHrAccess(ctx, employee);
  if (removed.length === 0) return removed;
  await ctx.tenantDb.insert("auditEvents", {
    occurredAt: Date.now(),
    actorKind: "SYSTEM",
    actorPlatformRef: "hr-people-job",
    action: "hr.access.leaverEnded",
    entityTable: "hrEmployees",
    entityId: employee._id,
    warehouseId: employee.warehouseId,
    outcome: "ALLOWED",
    requestId: ctx.requestId,
    changes: removed.map((field) => ({ field, from: "true", to: "false" })),
  });
  return removed;
}

/**
 * Remove the person's HR employee and supervisor roles and answer which ones
 * went. Organization and HR administrators keep their roles, which only the
 * organization's own access screens may change.
 */
async function revokeHrAccess(
  ctx: Pick<TenantFunctionContext, "tenantDb" | "members" | "scheduler">,
  employee: Employee,
): Promise<readonly HrRole[]> {
  if (employee.userId === undefined) return [];
  const member = await ctx.members.get(employee.userId);
  if (member === null) return [];
  const removed: HrRole[] = [];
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
