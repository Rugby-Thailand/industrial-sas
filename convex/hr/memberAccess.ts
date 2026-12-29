/**
 * Giving and removing the two basic HR roles, Staff and Team lead, from the
 * person page. Every other role is given on the Access
 * page, where a sensitive one waits for a second administrator.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  deleteMemberRole,
  recheckMemberChat,
  roleCodes,
} from "../authorization";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { kickMenuSync } from "../lib/staffLineBindings";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { sensitiveCodesAmong } from "../model/authorization/featureRegistry";
import { ACCESS_PERMISSION } from "../model/authorization/navigationPermissions";
import { scopedEmployee } from "./employeeProfile";
import {
  fail,
  hrCommand,
  isRefusal,
  siteAllowed,
  siteScope,
  type Employee,
  type Refusal,
} from "./shared";

/**
 * Both are seeded with basic HR codes only. `setMemberAccess` checks what is
 * stored, so this never gives a sensitive code.
 */
export const GRANTABLE_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const;

/** Given on the Access page; the old lists in `setup.ts` name them too. */
const SHOWN_ROLES = [
  "HR_OFFICER",
  "HR_ADMIN",
  "PAYROLL_OFFICER",
  "PAYROLL_APPROVER",
  "ORG_ADMIN",
] as const;

export async function hrRoles(ctx: TenantFunctionContext) {
  const roles = new Map<string, Doc<"roles">>();
  for (const key of [...GRANTABLE_ROLES, ...SHOWN_ROLES]) {
    const role = await ctx.tenantDb
      .byIndex<Doc<"roles">>("roles", "by_orgId_key", [
        { field: "key", value: key },
      ])
      .unique();
    if (role !== null) roles.set(key, role);
  }
  return roles;
}

/**
 * The two basic roles of one employee's account, for the switches on their
 * page. Nothing here follows from the employee record: a role is there
 * because somebody gave it.
 */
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

/** More records of one account than a company makes; past it, refused. */
const MAX_RECORDS = 10;

/**
 * Whoever looks after some workplaces only gives these roles to the people
 * employed there. An account without an employee record is of no workplace,
 * and one with a record elsewhere is not only theirs.
 */
async function worksWhereActorLooks(
  ctx: TenantFunctionContext,
  userId: string,
): Promise<boolean> {
  const scope = await siteScope(ctx);
  if (scope.all) return true;
  const records = await ctx.tenantDb
    .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
      { field: "userId", value: userId },
    ])
    .take(MAX_RECORDS + 1);
  if (records.length === 0 || records.length > MAX_RECORDS) return false;
  for (const { warehouseId } of records)
    if (!(await siteAllowed(ctx, scope, warehouseId))) return false;
  return true;
}

const grantOf = (
  ctx: TenantFunctionContext,
  membershipId: string,
  roleId: string,
) =>
  ctx.tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [
        { field: "membershipId", value: membershipId },
        { field: "roleId", value: roleId },
      ],
    )
    .unique();

/**
 * Check that one of the two basic roles may be given to a membership, then
 * give it with `write`. It never gives a sensitive permission.
 */
export async function planBasicRole(
  ctx: TenantFunctionContext,
  membershipId: Id<"memberships">,
  key: (typeof GRANTABLE_ROLES)[number],
): Promise<Refusal | { readonly write: () => Promise<string> }> {
  const role = (await hrRoles(ctx)).get(key);
  if (role === undefined || role.status !== "ACTIVE")
    return fail("HR_ROLES_NOT_PROVISIONED");
  const existing = await grantOf(ctx, membershipId, role._id);
  if (existing !== null) return { write: () => Promise.resolve(existing._id) };
  const codes = await roleCodes(ctx.tenantDb, role);
  if (sensitiveCodesAmong(codes).length > 0)
    return fail("ROLE_HOLDS_SENSITIVE_ACCESS", "role");
  const grants = await ctx.tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: membershipId }],
    )
    .take(MEMBERSHIP_ROLE_LIMIT);
  if (grants.length >= MEMBERSHIP_ROLE_LIMIT) return fail("ROLE_LIMIT_REACHED");
  return {
    write: async () => {
      const id = await ctx.tenantDb.insert("membershipRoles", {
        membershipId,
        roleId: role._id,
        grantedAt: Date.now(),
        grantedByUserId: ctx.tenant.actor._id,
      });
      await recheckMemberChat(ctx.tenantDb, membershipId);
      await kickMenuSync(ctx.scheduler, ctx.tenantDb);
      return id;
    },
  };
}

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
