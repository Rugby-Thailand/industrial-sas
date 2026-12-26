/**
 * Giving and removing the two basic HR roles, Staff and Team lead, from the
 * person page and the HR settings. Every other role is given on the Access
 * page, where a sensitive one waits for a second administrator.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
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
import { activeMembersPage, MAX_MEMBERS } from "./memberLists";
import { hrListInput, hrPageArgs } from "./pagination";
import {
  fail,
  hrCommand,
  siteAllowed,
  siteScope,
  type Employee,
} from "./shared";

/**
 * Both are seeded with basic HR codes only. `setMemberAccess` checks what is
 * stored, so this never gives a sensitive code.
 */
const GRANTABLE_ROLES = ["HR_EMPLOYEE", "HR_SUPERVISOR"] as const;

/** Given on the Access page; the settings only show who holds them. */
const SHOWN_ROLES = [
  "HR_OFFICER",
  "HR_ADMIN",
  "PAYROLL_OFFICER",
  "PAYROLL_APPROVER",
  "ORG_ADMIN",
] as const;

async function hrRoles(ctx: TenantFunctionContext) {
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

export const accessMembers = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: ACCESS_PERMISSION.basicRolesAssign,
  target: { table: "membershipRoles" },
  handler: async (ctx) => {
    const members = await ctx.members.listActive(MAX_MEMBERS);
    if (members === null) return { ok: false as const, code: "LIMIT_EXCEEDED" };
    const roles = await hrRoles(ctx);
    const byId = new Map(
      [...roles.values()].map((role) => [role._id, role.key]),
    );
    const items = [];
    for (const member of members) {
      const grants = await ctx.tenantDb
        .byIndex<Doc<"membershipRoles">>(
          "membershipRoles",
          "by_orgId_membershipId_roleId",
          [{ field: "membershipId", value: member.membershipId }],
        )
        .take(MEMBERSHIP_ROLE_LIMIT);
      const keys = grants
        .map((grant) => byId.get(grant.roleId))
        .filter((key): key is string => key !== undefined);
      items.push({
        userId: member.userId,
        displayName: member.displayName,
        roles: keys,
      });
    }
    items.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      ok: true as const,
      provisioned: GRANTABLE_ROLES.every(
        (key) => roles.get(key)?.status === "ACTIVE",
      ),
      items,
    };
  },
});

/**
 * HR access for every active member, searchable and a page at a time. Each
 * toggle still re-validates the member and role in `setMemberAccess`.
 */
export const accessMembersPage = queryWithOrg({
  args: { ...hrPageArgs, search: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: ACCESS_PERMISSION.basicRolesAssign,
  target: { table: "membershipRoles" },
  handler: async (ctx, args) => {
    const input = hrListInput(args);
    if (!input.ok) return input;
    const roles = await hrRoles(ctx);
    const byId = new Map(
      [...roles.values()].map((role) => [role._id as string, role.key]),
    );
    const page = await activeMembersPage(
      ctx,
      args,
      input,
      "access-members",
      async (member) => {
        const grants = await ctx.tenantDb
          .byIndex<Doc<"membershipRoles">>(
            "membershipRoles",
            "by_orgId_membershipId_roleId",
            [{ field: "membershipId", value: member.membershipId }],
          )
          .take(MEMBERSHIP_ROLE_LIMIT);
        return {
          userId: member.userId,
          displayName: member.displayName,
          roles: grants
            .map((grant) => byId.get(grant.roleId))
            .filter((key): key is string => key !== undefined),
        };
      },
    );
    return {
      ok: true as const,
      provisioned: GRANTABLE_ROLES.every(
        (key) => roles.get(key)?.status === "ACTIVE",
      ),
      ...page,
    };
  },
});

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
        const existing = await ctx.tenantDb
          .byIndex<Doc<"membershipRoles">>(
            "membershipRoles",
            "by_orgId_membershipId_roleId",
            [
              { field: "membershipId", value: member.membershipId },
              { field: "roleId", value: role._id },
            ],
          )
          .unique();
        const changes = (from: string, to: string) => [
          { field: "targetMembershipId", to: member.membershipId },
          { field: args.role, from, to },
        ];
        if (args.granted && existing === null) {
          const codes = await roleCodes(ctx.tenantDb, role);
          if (sensitiveCodesAmong(codes).length > 0)
            return fail("ROLE_HOLDS_SENSITIVE_ACCESS", "role");
          const grants = await ctx.tenantDb
            .byIndex<Doc<"membershipRoles">>(
              "membershipRoles",
              "by_orgId_membershipId_roleId",
              [{ field: "membershipId", value: member.membershipId }],
            )
            .take(MEMBERSHIP_ROLE_LIMIT);
          if (grants.length >= MEMBERSHIP_ROLE_LIMIT)
            return fail("ROLE_LIMIT_REACHED");
          const id = await ctx.tenantDb.insert("membershipRoles", {
            membershipId: member.membershipId,
            roleId: role._id,
            grantedAt: Date.now(),
            grantedByUserId: ctx.tenant.actor._id,
          });
          await recheckMemberChat(ctx.tenantDb, member.membershipId);
          await kickMenuSync(ctx.scheduler, ctx.tenantDb);
          return { documentId: id, changes: changes("false", "true") };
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
