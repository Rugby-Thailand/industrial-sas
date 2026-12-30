/**
 * Somebody came in with an invitation: link their account to the one employee
 * it was sent for and give them the staff role at that person's workplace.
 *
 * The invitation row says who it is for. Clerk only carries its ID, so nothing
 * in the message can name another person, and a row that was used, taken back
 * or refused links nobody.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { ACCESS_PERMISSION, HR_PERMISSION } from "../lib/permissions";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { isEmployedOn } from "../model/hr/schedule";
import { scopedEmployee } from "./employeeProfile";
import { employeeSaveOf, planEmployeeSave } from "./employeeSave";
import { jobContext } from "./jobContext";
import { planBasicRole } from "./basicRoles";
import { hasLeft } from "./plannedChanges";
import {
  employmentOf,
  fail,
  holds,
  hrCommand,
  isRefusal,
  orgClock,
  type Employee,
} from "./shared";

export type Invitation = Doc<"hrInvitations">;
/** A period that is just closing holds the employee list still for a while. */
const WAIT_MS = 5 * 60_000;
const MOST_WAITS = 36;

/**
 * Link and give access as the person who invited, or as who presses "link"
 * later. Everything is checked before the first write.
 */
export async function joinPerson(
  ctx: TenantFunctionContext,
  invitation: Invitation,
  userId: Id<"users">,
) {
  const clock = orgClock(ctx);
  if (clock === null) return fail("TIMEZONE_UNSUPPORTED");
  const member = await ctx.members.get(userId);
  if (member === null || !member.active)
    return fail("MEMBER_UNAVAILABLE", "userId");
  if (userId === invitation.createdByUserId || userId === ctx.tenant.actor._id)
    return fail("INVITE_OWN_ACCOUNT");
  const employee = await scopedEmployee(ctx, invitation.employeeId);
  // Moved to a workplace the inviter does not look after.
  if (employee === null) return fail("INVITE_SENDER_ENDED");
  if (
    employee.status !== "ACTIVE" ||
    (await hasLeft(ctx, employee, clock.today)) ||
    !stillEmployed(employee, clock.today)
  )
    return fail("INVITE_PERSON_LEFT");
  // An account that is gone, as after a rehire, makes room for the new one.
  if (employee.userId !== userId && (await inUse(ctx, employee.userId)))
    return fail("INVITE_HAS_ACCOUNT");
  const link =
    employee.userId === userId
      ? null
      : await planEmployeeSave(ctx, employeeSaveOf(employee, { userId }));
  if (link !== null && isRefusal(link)) return link;
  const role = await planBasicRole(ctx, member.membershipId, "HR_EMPLOYEE");
  if (isRefusal(role)) return role;
  const membership = await ctx.tenantDb.get<Doc<"memberships">>(
    "memberships",
    member.membershipId,
  );
  const workplace = [
    { field: "membershipId", value: member.membershipId },
    { field: "warehouseId", value: employee.warehouseId },
  ];
  const known = await ctx.tenantDb
    .byIndex<Doc<"membershipWarehouses">>(
      "membershipWarehouses",
      "by_orgId_membershipId_warehouseId",
      workplace,
    )
    .unique();

  const saved = await link?.write();
  await role.write();
  if (membership?.scopeMode === "WAREHOUSE_SCOPED" && known === null)
    await ctx.tenantDb.insert("membershipWarehouses", {
      membershipId: member.membershipId,
      warehouseId: employee.warehouseId,
    });
  await ctx.tenantDb.patch("hrInvitations", invitation._id, {
    status: "JOINED",
    joinedUserId: userId,
    email: undefined,
    problem: undefined,
    version: invitation.version + 1,
    updatedAt: Date.now(),
  });
  return {
    documentId: invitation._id,
    warehouseId: employee.warehouseId,
    changes: [
      { field: "employeeId", to: employee._id },
      ...(saved?.changes ?? []),
      { field: "HR_EMPLOYEE", to: "true" },
    ],
  };
}

/** Whether this account is an active member now. */
export const inUse = async (
  ctx: Pick<TenantFunctionContext, "members">,
  userId: Id<"users"> | undefined,
): Promise<boolean> =>
  userId !== undefined && (await ctx.members.get(userId))?.active === true;

/** Employed now, or hired and about to start. */
export const stillEmployed = (employee: Employee, today: string) =>
  isEmployedOn(
    employmentOf(employee),
    employee.employmentStartDate > today ? employee.employmentStartDate : today,
  );

/** Runs once after the membership was saved, and again while a period closes. */
export const joined = internalMutation({
  args: {
    invitation: v.string(),
    clerkOrganizationId: v.string(),
    clerkMembershipId: v.string(),
    waited: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (raw, args) => {
    const organization = await raw.db
      .query("organizations")
      .withIndex("by_clerkOrganizationId", (q) =>
        q.eq("clerkOrganizationId", args.clerkOrganizationId),
      )
      .unique();
    const id = raw.db.normalizeId("hrInvitations", args.invitation);
    const row = id === null ? null : await raw.db.get(id);
    if (
      organization === null ||
      row?.orgId !== organization._id ||
      (row.status !== "SENDING" && row.status !== "SENT")
    )
      return null;
    const membership = await raw.db
      .query("memberships")
      .withIndex("by_orgId_clerkMembershipId", (q) =>
        q
          .eq("orgId", organization._id)
          .eq("clerkMembershipId", args.clerkMembershipId),
      )
      .unique();
    if (membership?.status !== "ACTIVE") return null;

    const waited = args.waited ?? 0;
    const requestId = `invite-${row._id}-${waited}`;
    const ctx = await jobContext(raw, {
      orgId: row.orgId,
      userId: row.createdByUserId,
      permissionCode: HR_PERMISSION.peopleManage,
      source: "invitation",
      requestId,
    });
    // Whoever invited must still be allowed to; else HR links it by hand.
    const result =
      ctx !== null && (await holds(ctx, ACCESS_PERMISSION.basicRolesAssign))
        ? await hrCommand(ctx, {
            operation: "hr.invitation.join",
            requestId,
            payload: { invitation: row._id, userId: membership.userId },
            table: "hrInvitations",
            run: () => joinPerson(ctx, row, membership.userId),
          })
        : fail("INVITE_SENDER_ENDED");
    if (result.written) return null;
    if (result.error.code === "HR_PERIOD_CLOSING" && waited < MOST_WAITS) {
      await raw.scheduler.runAfter(WAIT_MS, internal.hr.invitationJoin.joined, {
        ...args,
        waited: waited + 1,
      });
      return null;
    }
    await raw.db.patch("hrInvitations", row._id, {
      status: "UNLINKED",
      joinedUserId: membership.userId,
      email: undefined,
      problem: result.error.code,
      version: row.version + 1,
      updatedAt: Date.now(),
    });
    return null;
  },
});
