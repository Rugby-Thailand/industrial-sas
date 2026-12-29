/**
 * Giving and removing the two basic HR roles, Staff and Team lead, from the
 * person page. Every other role is given on the Access
 * page, where a sensitive one waits for a second administrator.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { deleteMemberRole } from "../authorization";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { ACCESS_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  GRANTABLE_ROLES,
  grantOf,
  hrRoles,
  planBasicRole,
  worksWhereActorLooks,
} from "./basicRoles";
import { scopedEmployee } from "./employeeProfile";
import { fail, hrCommand, isRefusal } from "./shared";

export const employeeAccess = queryWithOrg({
  args: { employeeId: v.string() },
  returns: v.any(),
  permissionCode: ACCESS_PERMISSION.basicRolesAssign,
  target: { table: "membershipRoles" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    const roles = await hrRoles(ctx);
    const provisioned = GRANTABLE_ROLES.every(
      (key) => roles.get(key)?.status === "ACTIVE",
    );
    const member =
      employee.userId === undefined
        ? null
        : await ctx.members.get(employee.userId);
    if (member === null || !member.active)
      return { ok: true as const, provisioned, account: null };
    if (!(await worksWhereActorLooks(ctx, member.userId)))
      return { ok: false as const, code: "NOT_FOUND" };
    const held = [];
    for (const key of GRANTABLE_ROLES) {
      const role = roles.get(key);
      if (role === undefined) continue;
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
      if (grant !== null) held.push(key);
    }
    return {
      ok: true as const,
      provisioned,
      account: {
        userId: member.userId,
        isSelf: member.userId === ctx.tenant.actor._id,
        roles: held,
      },
    };
  },
});

export const setMemberAccess = mutationWithOrg({
  args: {
    requestId: v.string(),
    userId: v.id("users"),
    role: v.union(v.literal("HR_EMPLOYEE"), v.literal("HR_SUPERVISOR")),
    granted: v.boolean(),
  },
  returns: v.any(),
  permissionCode: ACCESS_PERMISSION.basicRolesAssign,
  target: { table: "membershipRoles" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.access.set",
      requestId: args.requestId,
      payload: { userId: args.userId, role: args.role, granted: args.granted },
      table: "membershipRoles",
      run: async () => {
        const member = await ctx.members.get(args.userId);
        if (member === null || !member.active)
          return fail("MEMBER_UNAVAILABLE", "userId");
        if (args.granted && member.userId === ctx.tenant.actor._id)
          return fail("SELF_ESCALATION", "userId");
        if (!(await worksWhereActorLooks(ctx, member.userId)))
          return fail("MEMBER_OTHER_WORKPLACE", "userId");
        const role = (await hrRoles(ctx)).get(args.role);
        if (role === undefined || role.status !== "ACTIVE")
          return fail("HR_ROLES_NOT_PROVISIONED");
        const existing = await grantOf(ctx, member.membershipId, role._id);
        const changes = (from: string, to: string) => [
          { field: "targetMembershipId", to: member.membershipId },
          { field: args.role, from, to },
        ];
        if (args.granted && existing === null) {
          const plan = await planBasicRole(ctx, member.membershipId, args.role);
          if (isRefusal(plan)) return plan;
          return {
            documentId: await plan.write(),
            changes: changes("false", "true"),
          };
        }
        if (!args.granted && existing !== null) {
          await deleteMemberRole(ctx.tenantDb, existing, ctx.scheduler);
          return {
            documentId: existing._id,
            changes: changes("true", "false"),
          };
        }
        return { documentId: existing?._id ?? role._id, changes: [] };
      },
    }),
});
