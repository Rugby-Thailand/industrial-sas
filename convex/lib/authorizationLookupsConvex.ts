import type { GenericDatabaseReader } from "convex/server";

import type { DataModel } from "../schema";
import {
  MEMBERSHIP_ROLE_LIMIT,
  ROLE_PERMISSION_LIMIT,
  STEP_UP_EVENT_LIMIT,
  type AuthorizationFactLookups,
  type DeviceDocument,
  type EntitlementDocument,
  type FeatureSwitchDocument,
  type MembershipRoleDocument,
  type RoleDocument,
  type RolePermissionDocument,
  type SessionsAuditDocument,
} from "./authorization";
import {
  createConvexTenantContextLookups,
  memoizeLookup,
} from "./tenantContextLookups";
import { TenantDbError } from "./tenantDb";

const EXACT_TAKE = 2;

export interface AuthorizationLookupContext {
  readonly db: GenericDatabaseReader<DataModel>;
}

export function createConvexAuthorizationLookups(
  ctx: AuthorizationLookupContext,
  requestId: string,
  contextLookups = createConvexTenantContextLookups(ctx, requestId),
  reuse = false,
): AuthorizationFactLookups {
  const { db } = ctx;

  const invalidResult = (): TenantDbError =>
    new TenantDbError("INVALID_INDEX_RESULT", requestId);

  const atMostOne = <Document>(rows: readonly Document[]): Document | null => {
    if (!Array.isArray(rows)) throw invalidResult();
    if (rows.length !== 1) return null;
    const row = rows[0];
    if (row === null || typeof row !== "object") throw invalidResult();
    return row;
  };

  const boundedLimit = (limit: number, maximum: number): number => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
      throw new TenantDbError("INVALID_LIMIT", requestId);
    }
    return limit;
  };

  // Context and authorization must select the same current membership after a
  // re-add. Historical revoked rows cannot invalidate a fresh scoped grant.
  const findMembership: AuthorizationFactLookups["findMembership"] =
    contextLookups.findMembershipByOrganizationAndUser;

  const listMembershipRoles: AuthorizationFactLookups["listMembershipRoles"] =
    async ({
      orgId,
      membershipId,
      limit,
    }): Promise<readonly MembershipRoleDocument[]> => {
      const rows = await db
        .query("membershipRoles")
        // The `["orgId", "membershipId"]` prefix of
        // `["orgId", "membershipId", "roleId"]`: every role of one membership,
        // bounded by `take`.
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", orgId).eq("membershipId", membershipId),
        )
        .take(boundedLimit(limit, MEMBERSHIP_ROLE_LIMIT));
      if (!Array.isArray(rows)) throw invalidResult();
      // A mismatching row is raised, never dropped: an index that answered
      // outside its range must not look like a membership with fewer roles.
      for (const row of rows) {
        if (row.orgId !== orgId || row.membershipId !== membershipId) {
          throw invalidResult();
        }
      }
      return rows;
    };

  const findRole: AuthorizationFactLookups["findRole"] = async ({
    orgId,
    roleId,
  }): Promise<RoleDocument | null> => {
    const normalized = db.normalizeId("roles", roleId);
    if (normalized === null) return null;
    const role = await db.get("roles", normalized);
    if (role === null) return null;
    if (role._id !== normalized) throw invalidResult();

    return role.orgId === orgId ? role : null;
  };

  const findRolePermission: AuthorizationFactLookups["findRolePermission"] =
    async ({
      orgId,
      roleId,
      permissionCode,
    }): Promise<RolePermissionDocument | null> => {
      const rows = await db
        .query("rolePermissions")
        // The full triple, so this is an exact read: "does this role grant this
        // code" rather than "what does this role grant".
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q
            .eq("orgId", orgId)
            .eq("roleId", roleId)
            .eq("permissionCode", permissionCode),
        )
        .take(EXACT_TAKE);
      const grant = atMostOne(rows);
      if (grant === null) return null;
      return grant.orgId === orgId &&
        grant.roleId === roleId &&
        grant.permissionCode === permissionCode
        ? grant
        : null;
    };

  const listRolePermissions: AuthorizationFactLookups["listRolePermissions"] =
    async ({
      orgId,
      roleId,
      limit,
    }): Promise<readonly RolePermissionDocument[]> => {
      const rows = await db
        .query("rolePermissions")
        // The `["orgId", "roleId"]` prefix: everything one role grants in a
        // single range read, so grant loading scales with roles, not codes.
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", orgId).eq("roleId", roleId),
        )
        .take(boundedLimit(limit, ROLE_PERMISSION_LIMIT + 1));
      if (!Array.isArray(rows)) throw invalidResult();
      for (const row of rows) {
        if (row.orgId !== orgId || row.roleId !== roleId) throw invalidResult();
      }
      return rows;
    };

  const findFeatureSwitch: AuthorizationFactLookups["findFeatureSwitch"] =
    async ({ orgId, switchKey }): Promise<FeatureSwitchDocument | null> => {
      const rows = await db
        .query("featureSwitches")
        .withIndex("by_orgId_switchKey", (q) =>
          q.eq("orgId", orgId).eq("switchKey", switchKey),
        )
        .take(EXACT_TAKE);
      if (!Array.isArray(rows)) throw invalidResult();
      if (rows.length === 0) return null;
      // Two rows for one key is ambiguous; the caller reads a throw as off.
      if (rows.length > 1) throw invalidResult();
      const row = atMostOne(rows);
      if (row === null) return null;
      return row.orgId === orgId && row.switchKey === switchKey ? row : null;
    };

  const findMembershipWarehouse: AuthorizationFactLookups["findMembershipWarehouse"] =
    contextLookups.findMembershipWarehouse;

  const findEntitlement: AuthorizationFactLookups["findEntitlement"] = async ({
    orgId,
    key,
  }): Promise<EntitlementDocument | null> => {
    const rows = await db
      .query("entitlements")
      .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
      .take(EXACT_TAKE);
    const entitlement = atMostOne(rows);
    if (entitlement === null) return null;
    return entitlement.orgId === orgId && entitlement.key === key
      ? entitlement
      : null;
  };

  const listRecentSessionEvents: AuthorizationFactLookups["listRecentSessionEvents"] =
    async ({
      orgId,
      userId,
      notBefore,
      limit,
    }): Promise<readonly SessionsAuditDocument[]> => {
      if (!Number.isFinite(notBefore)) {
        throw new TenantDbError("INVALID_INDEX_QUERY", requestId);
      }
      const rows = await db
        .query("sessionsAudit")
        // `["orgId", "userId"]` equality and an *indexed range* on the third
        // field: a range is part of the index read, not a `.filter()` over rows
        // the database already paid to load.
        .withIndex("by_orgId_userId_occurredAt", (q) =>
          q
            .eq("orgId", orgId)
            .eq("userId", userId)
            .gte("occurredAt", notBefore),
        )
        // Newest first: the only reason this adapter holds a raw database.
        .order("desc")
        .take(boundedLimit(limit, STEP_UP_EVENT_LIMIT));
      if (!Array.isArray(rows)) throw invalidResult();
      for (const row of rows) {
        if (row.orgId !== orgId || row.userId !== userId) {
          throw invalidResult();
        }
      }
      return rows;
    };

  const findDeviceByInstallationId: AuthorizationFactLookups["findDeviceByInstallationId"] =
    async ({ orgId, installationId }): Promise<DeviceDocument | null> => {
      const rows = await db
        .query("devices")
        .withIndex("by_orgId_installationId", (q) =>
          q.eq("orgId", orgId).eq("installationId", installationId),
        )
        .take(EXACT_TAKE);
      const device = atMostOne(rows);
      if (device === null) return null;

      return device.orgId === orgId && device.installationId === installationId
        ? device
        : null;
    };

  return Object.freeze({
    findMembership,
    listMembershipRoles: reuse
      ? memoizeLookup(listMembershipRoles)
      : listMembershipRoles,
    findRole: reuse ? memoizeLookup(findRole) : findRole,
    findRolePermission: reuse
      ? memoizeLookup(findRolePermission)
      : findRolePermission,
    listRolePermissions: reuse
      ? memoizeLookup(listRolePermissions)
      : listRolePermissions,
    findFeatureSwitch,
    findMembershipWarehouse,
    findEntitlement,
    listRecentSessionEvents,
    findDeviceByInstallationId,
  });
}
