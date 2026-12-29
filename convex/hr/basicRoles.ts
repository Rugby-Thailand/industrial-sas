/**
 * The two basic HR roles, Staff and Team lead: which there are, who may give
 * them to whom, and giving back what a leaving took.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { recheckMemberChat, roleCodes } from "../authorization";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { kickMenuSync } from "../lib/staffLineBindings";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { sensitiveCodesAmong } from "../model/authorization/featureRegistry";
import { ACCESS_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  fail,
  holds,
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
/** More records of one account than a company makes; past it, refused. */
const MAX_RECORDS = 10;

/**
 * Whoever looks after some workplaces only gives these roles to the people
 * employed there. An account without an employee record is of no workplace,
 * and one with a record elsewhere is not only theirs.
 */
export async function worksWhereActorLooks(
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

export const grantOf = (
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

type BasicRole = (typeof GRANTABLE_ROLES)[number];

/**
 * Give back the roles a leaving took from somebody who stays: exactly those,
 * under the rules of giving them by hand. `left` are the ones that whoever
 * asks may not give back, or that cannot be given now.
 */
export async function planRolesBack(
  ctx: TenantFunctionContext,
  employee: Employee,
  taken: readonly BasicRole[],
): Promise<{
  readonly back: readonly {
    readonly key: BasicRole;
    readonly write: () => Promise<string>;
  }[];
  readonly left: readonly BasicRole[];
}> {
  if (taken.length === 0) return { back: [], left: [] };
  const member =
    employee.userId === undefined
      ? null
      : await ctx.members.get(employee.userId);
  if (member === null || !member.active) return { back: [], left: taken };
  const roles = await hrRoles(ctx);
  const missing: BasicRole[] = [];
  for (const key of taken) {
    const role = roles.get(key);
    if (
      role === undefined ||
      (await grantOf(ctx, member.membershipId, role._id)) === null
    )
      missing.push(key);
  }
  const may =
    member.userId !== ctx.tenant.actor._id &&
    (await holds(ctx, ACCESS_PERMISSION.basicRolesAssign)) &&
    (await worksWhereActorLooks(ctx, member.userId));
  if (!may) return { back: [], left: missing };
  const back = [];
  const left: BasicRole[] = [];
  for (const key of missing) {
    const plan = await planBasicRole(ctx, member.membershipId, key);
    if (isRefusal(plan)) left.push(key);
    else back.push({ key, write: plan.write });
  }
  return { back, left };
}
