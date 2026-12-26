import type { Doc, Id } from "../_generated/dataModel";
import {
  NAVIGATION_PERMISSION_CODES,
  type NavigationPermissionCode,
} from "../model/authorization/navigationPermissions";
import {
  sourceGrantsTargets,
  splitGranting,
  withBridgedCodes,
} from "../model/authorization/roleSplits";

import {
  MEMBERSHIP_ROLE_LIMIT,
  ROLE_PERMISSION_LIMIT,
  type AuthorizationFactLookups,
} from "./authorization";
import type { TenantDocumentAccess } from "./tenantDb";
import type { ActiveTenantContext } from "./tenantContext";
import type { TenantFunctionContext } from "./tenantFunctions";

type MembershipRoleDocument = Doc<"membershipRoles">;
type RoleDocument = Doc<"roles">;
type RolePermissionDocument = Doc<"rolePermissions">;

export async function grantedNavigationPermissions(
  ctx: TenantFunctionContext,
): Promise<NavigationPermissionCode[]> {
  return grantedPermissionsAmong(ctx, NAVIGATION_PERMISSION_CODES);
}

/**
 * The requested codes any active role grants: one bounded range read per
 * role, so the read count follows the roles held, never the codes asked
 * about (E4.5). A role with more rows than the limit grants nothing. A role
 * saved before a split still grants its codes through the split's source.
 */
async function resolveActiveRoleGrants<Code extends string>(
  codes: readonly Code[],
  roles: readonly RoleDocument[],
  listPermissions: (
    roleId: Id<"roles">,
  ) => Promise<readonly RolePermissionDocument[]>,
): Promise<Code[]> {
  if (codes.length === 0) return [];
  const held = new Set<string>();
  const perRole = await Promise.all(
    roles.map(async (role) => {
      const rows = await listPermissions(role._id);
      return rows.length > ROLE_PERMISSION_LIMIT
        ? []
        : withBridgedCodes(
            rows
              .filter((row) => row.roleId === role._id)
              .map((row) => row.permissionCode),
            role,
          );
    }),
  );
  for (const roleCodes of perRole) {
    for (const code of roleCodes) held.add(code);
  }
  return codes.filter((code) => held.has(code));
}

/** Scoped capability: callers cannot supply another tenant, member or role. */
export function createPermissionGrants(
  tenant: ActiveTenantContext,
  lookups: AuthorizationFactLookups,
) {
  return async (codes: readonly string[]): Promise<readonly string[]> => {
    const orgId = tenant.organization._id;
    const membershipId = tenant.membership._id;
    const grants = await lookups.listMembershipRoles({
      orgId,
      membershipId,
      limit: MEMBERSHIP_ROLE_LIMIT,
    });
    const roles = await Promise.all(
      grants.map((grant) =>
        grant.orgId === orgId && grant.membershipId === membershipId
          ? lookups.findRole({ orgId, roleId: grant.roleId })
          : null,
      ),
    );
    const active = roles.filter(
      (role): role is NonNullable<typeof role> =>
        role !== null && role.orgId === orgId && role.status === "ACTIVE",
    );
    return resolveActiveRoleGrants(codes, active, (roleId) =>
      lookups.listRolePermissions({
        orgId,
        roleId,
        limit: ROLE_PERMISSION_LIMIT + 1,
      }),
    );
  };
}

/**
 * Whether one role the caller already loaded grants a code. Every reader of
 * single `rolePermissions` rows goes through here, so none misses a role
 * that still grants the code through a split's source.
 */
export async function roleGrants(
  tenantDb: TenantDocumentAccess,
  role: RoleDocument,
  code: string,
): Promise<boolean> {
  const stores = async (permissionCode: string) => {
    const row = await tenantDb
      .byIndex<RolePermissionDocument>(
        "rolePermissions",
        "by_orgId_roleId_permissionCode",
        [
          { field: "roleId", value: role._id },
          { field: "permissionCode", value: permissionCode },
        ],
      )
      .unique();
    return row?.permissionCode === permissionCode;
  };
  if (role.status !== "ACTIVE") return false;
  if (await stores(code)) return true;
  const split = splitGranting(code);
  return (
    split !== undefined &&
    sourceGrantsTargets(role, split) &&
    (await stores(split.source))
  );
}

/** The subset of `codes` the actor holds through an active role. */
export async function grantedPermissionsAmong<Code extends string>(
  ctx: TenantFunctionContext,
  codes: readonly Code[],
): Promise<Code[]> {
  if (ctx.permissionGrants) {
    const granted = new Set(await ctx.permissionGrants(codes));
    return codes.filter((code) => granted.has(code));
  }
  return await grantedPermissionsForMembership(
    ctx.tenantDb,
    ctx.tenant.membership._id,
    codes,
  );
}

/** Organization-scoped grant lookup for a membership already resolved by the caller. */
export async function grantedPermissionsForMembership<Code extends string>(
  tenantDb: TenantDocumentAccess,
  membershipId: Id<"memberships">,
  codes: readonly Code[],
): Promise<Code[]> {
  const grants = await tenantDb
    .byIndex<MembershipRoleDocument>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: membershipId }],
    )
    .take(MEMBERSHIP_ROLE_LIMIT + 1);
  if (grants.length > MEMBERSHIP_ROLE_LIMIT) return [];
  const roles = await Promise.all(
    grants.map(async (grant) => {
      if (grant.membershipId !== membershipId) return null;
      return tenantDb.get<RoleDocument>("roles", grant.roleId);
    }),
  );
  const activeRoles = roles.filter(
    (role): role is NonNullable<typeof role> =>
      role !== null && role.status === "ACTIVE",
  );
  return resolveActiveRoleGrants(codes, activeRoles, (roleId) =>
    tenantDb
      .byIndex<RolePermissionDocument>(
        "rolePermissions",
        "by_orgId_roleId_permissionCode",
        [{ field: "roleId", value: roleId }],
      )
      .take(ROLE_PERMISSION_LIMIT + 1),
  );
}

type OwnerContext = Pick<TenantFunctionContext, "tenantDb" | "members">;

/**
 * Whether a record's owner can still act on it at its destination: an
 * active member holding the permission whose own warehouse scope reaches
 * that destination. Another member may take over a record whose owner
 * cannot, so losing a warehouse never strands the owner's open work.
 */
export function ownerCanAct(ctx: OwnerContext, permissionCode: string) {
  const cache = new Map<string, Promise<boolean>>();
  const check = async (userId: string, warehouseId: string) => {
    const member = await ctx.members.get(userId);
    if (!member?.active) return false;
    const [grants, membership] = await Promise.all([
      grantedPermissionsForMembership(ctx.tenantDb, member.membershipId, [
        permissionCode,
      ]),
      ctx.tenantDb.get<Doc<"memberships">>("memberships", member.membershipId),
    ]);
    if (grants.length === 0 || membership === null) return false;
    if (membership.scopeMode === "ORG_WIDE") return true;
    const grant = await ctx.tenantDb
      .byIndex<Doc<"membershipWarehouses">>(
        "membershipWarehouses",
        "by_orgId_membershipId_warehouseId",
        [
          { field: "membershipId", value: membership._id },
          { field: "warehouseId", value: warehouseId },
        ],
      )
      .unique();
    return grant !== null;
  };
  return (userId: string, warehouseId: string): Promise<boolean> => {
    const key = `${userId}:${warehouseId}`;
    let able = cache.get(key);
    if (able === undefined) {
      able = check(userId, warehouseId);
      cache.set(key, able);
    }
    return able;
  };
}
