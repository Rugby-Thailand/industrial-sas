import { v, type Infer } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { seedPermissionDefinitions } from "../lib/authorizationSeedConvex";
import { createMemberDirectory } from "../lib/memberDirectory";
import {
  CUSTOMER_LINE_PERMISSION_CODES,
  DEFAULT_ROLES,
  PERMISSIONS_BY_CODE,
} from "../lib/permissions";
import {
  ACCESS_PERMISSION,
  GRANULAR_PERMISSION_CODES,
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
  PROCUREMENT_PERMISSION_CODES,
  PROCUREMENT_REQUEST_PERMISSION,
} from "../model/authorization/navigationPermissions";

/*
 * Opt-in Purchasing provisioning, run per pilot organization by an
 * operator. Deployment alone grants nothing: the `procurement.*` codes are
 * absent from DEFAULT_ROLES, and every function also requires the
 * `procurement` entitlement. Requests, approvals, policy administration,
 * sourcing, order release, receipt, the Finance read and automatic release
 * administration are provisioned.
 */

const OWN_REQUEST_CELLS = [
  PROCUREMENT_REQUEST_PERMISSION.create,
  PROCUREMENT_REQUEST_PERMISSION.update,
] as const;

/*
 * Grid cells for one's own requests ride along with `request.own`, so a
 * seeded role keeps the same access in granular mode (E2.2, E7.4).
 */
const PROVISIONED_CODES = [
  PROCUREMENT_PERMISSION.requestOwn,
  ...OWN_REQUEST_CELLS,
  PROCUREMENT_PERMISSION.approvalDecide,
  PROCUREMENT_PERMISSION.policyManage,
  PROCUREMENT_PERMISSION.sourcingManage,
  PROCUREMENT_PERMISSION.orderRelease,
  PROCUREMENT_PERMISSION.receiptRecord,
  PROCUREMENT_PERMISSION.financeRead,
  PROCUREMENT_PERMISSION.releaseManage,
] as const;

/** Module roles an operator can assign; created on enable when absent. */
export const PROCUREMENT_ROLES = Object.freeze({
  PROCUREMENT_REQUESTER: {
    name: "Purchasing requester",
    description: "Raises and follows their own purchase requests.",
    permissionCodes: [PROCUREMENT_PERMISSION.requestOwn, ...OWN_REQUEST_CELLS],
  },
  PROCUREMENT_APPROVER: {
    name: "Purchasing approver",
    description: "Raises requests and decides those routed to them.",
    permissionCodes: [
      PROCUREMENT_PERMISSION.requestOwn,
      ...OWN_REQUEST_CELLS,
      PROCUREMENT_PERMISSION.approvalDecide,
    ],
  },
  PROCUREMENT_BUYER: {
    name: "Purchasing buyer",
    description:
      "Orders approved demand, then authorizes and records sending purchase orders.",
    permissionCodes: [
      PROCUREMENT_PERMISSION.sourcingManage,
      PROCUREMENT_PERMISSION.orderRelease,
    ],
  },
  PROCUREMENT_RECEIVER: {
    name: "Purchasing receiver",
    description:
      "Verifies deliveries and service acceptance against issued purchase orders.",
    permissionCodes: [PROCUREMENT_PERMISSION.receiptRecord],
  },
  PROCUREMENT_FINANCE: {
    name: "Purchasing finance",
    description:
      "Reads issued purchase orders and their verified receipt evidence.",
    permissionCodes: [PROCUREMENT_PERMISSION.financeRead],
  },
} as const);
type ProcurementRoleKey = keyof typeof PROCUREMENT_ROLES;

async function roleByKey(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  key: string,
) {
  return await ctx.db
    .query("roles")
    .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
    .unique();
}

async function grant(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  roleId: Id<"roles">,
  permissionCode: string,
): Promise<boolean> {
  const existing = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_roleId_permissionCode", (q) =>
      q
        .eq("orgId", orgId)
        .eq("roleId", roleId)
        .eq("permissionCode", permissionCode),
    )
    .first();
  if (existing !== null) return false;
  await ctx.db.insert("rolePermissions", { orgId, roleId, permissionCode });
  return true;
}

async function ensureRole(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  key: ProcurementRoleKey,
): Promise<Id<"roles">> {
  const existing = await roleByKey(ctx, orgId, key);
  if (existing !== null) return existing._id;
  const definition = PROCUREMENT_ROLES[key];
  const roleId = await ctx.db.insert("roles", {
    orgId,
    key,
    name: definition.name,
    description: definition.description,
    status: "ACTIVE",
    seeded: true,
  });
  for (const code of definition.permissionCodes)
    await grant(ctx, orgId, roleId, code);
  return roleId;
}

export const enableResult = v.object({
  orgAdmin: v.union(
    v.literal("upgraded"),
    v.literal("current"),
    v.literal("customized"),
    v.literal("missing"),
  ),
  added: v.number(),
  /** Custom administrator copies: reported, never broadened (E2.2). */
  customAdminRoleIds: v.optional(v.array(v.id("roles"))),
});

/** Active custom roles holding Access administration, so an operator can follow up. */
async function customAdminRoles(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
): Promise<{ customAdminRoleIds?: Id<"roles">[] }> {
  const holders = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_permissionCode", (q) =>
      q.eq("orgId", orgId).eq("permissionCode", ACCESS_PERMISSION.rolesManage),
    )
    .take(100);
  const ids: Id<"roles">[] = [];
  for (const holder of holders) {
    const role = await ctx.db.get("roles", holder.roleId);
    if (role !== null && !role.seeded && role.status === "ACTIVE")
      ids.push(role._id);
  }
  return ids.length === 0 ? {} : { customAdminRoleIds: ids };
}

/**
 * Enable Purchasing for one organization: the entitlement, its settings
 * row (policy owner, request numbering), the module roles, and the
 * provisioned grants on a seeded, active ORG_ADMIN. A customized administrator role is
 * reported, never broadened. Idempotent.
 */
export async function enableProcurement(
  ctx: MutationCtx,
  {
    orgId,
    policyOwnerUserId,
  }: {
    readonly orgId: Id<"organizations">;
    readonly policyOwnerUserId?: Id<"users">;
  },
): Promise<Infer<typeof enableResult>> {
  if (
    policyOwnerUserId !== undefined &&
    !(await createMemberDirectory(ctx.db, orgId).get(policyOwnerUserId))?.active
  )
    throw new Error(
      "The policy owner has no active membership in this organization.",
    );
  await seedPermissionDefinitions(
    ctx,
    [...PROCUREMENT_PERMISSION_CODES, ...OWN_REQUEST_CELLS].map((code) =>
      PERMISSIONS_BY_CODE.get(code)!,
    ),
  );
  const entitlement = await ctx.db
    .query("entitlements")
    .withIndex("by_orgId_key", (q) =>
      q.eq("orgId", orgId).eq("key", PROCUREMENT_ENTITLEMENT),
    )
    .unique();
  if (entitlement === null)
    await ctx.db.insert("entitlements", {
      orgId,
      key: PROCUREMENT_ENTITLEMENT,
      enabled: true,
    });
  else if (!entitlement.enabled)
    await ctx.db.patch("entitlements", entitlement._id, { enabled: true });

  const settings = await ctx.db
    .query("procurementSettings")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .unique();
  if (settings === null)
    await ctx.db.insert("procurementSettings", {
      orgId,
      ...(policyOwnerUserId === undefined ? {} : { policyOwnerUserId }),
      policyVersion: 1,
      requestSequence: 0,
      updatedAt: Date.now(),
    });
  for (const key of Object.keys(PROCUREMENT_ROLES) as ProcurementRoleKey[])
    await ensureRole(ctx, orgId, key);

  await ctx.db.insert("auditEvents", {
    orgId,
    occurredAt: Date.now(),
    actorKind: "SYSTEM",
    actorPlatformRef: "procurement-provisioning",
    action: "procurement.enable",
    entityTable: "entitlements",
    outcome: "ALLOWED",
    requestId: `procurement-enable-${Date.now()}`,
  });
  const custom = await customAdminRoles(ctx, orgId);
  const admin = await roleByKey(ctx, orgId, "ORG_ADMIN");
  if (admin === null)
    return { orgAdmin: "missing" as const, added: 0, ...custom };
  if (!admin.seeded || admin.status !== "ACTIVE")
    return { orgAdmin: "customized" as const, added: 0, ...custom };
  const defaultCodes = DEFAULT_ROLES.find(
    (role) => role.key === "ORG_ADMIN",
  )!.permissionCodes;
  // The grid backfill's cells keep a seeded administrator seeded (E2.2).
  const allowedCodes = new Set([
    ...defaultCodes,
    ...CUSTOMER_LINE_PERMISSION_CODES,
    ...GRANULAR_PERMISSION_CODES,
    ...PROVISIONED_CODES,
  ]);
  const grants = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_roleId_permissionCode", (q) =>
      q.eq("orgId", orgId).eq("roleId", admin._id),
    )
    .take(allowedCodes.size + 1);
  const current = new Set(grants.map((row) => row.permissionCode));
  if (
    !defaultCodes.every((code) => current.has(code)) ||
    grants.some((row) => !allowedCodes.has(row.permissionCode))
  )
    return { orgAdmin: "customized" as const, added: 0, ...custom };
  let added = 0;
  for (const code of PROVISIONED_CODES)
    if (await grant(ctx, orgId, admin._id, code)) added += 1;
  return {
    orgAdmin: added > 0 ? ("upgraded" as const) : ("current" as const),
    added,
    ...custom,
  };
}

export const enableForOrganization = internalMutation({
  args: {
    orgId: v.id("organizations"),
    policyOwnerUserId: v.optional(v.id("users")),
  },
  returns: enableResult,
  handler: (ctx, args) => enableProcurement(ctx, args),
});

/** Turn the module off; records and grants stay for a later re-enable. */
export const disableForOrganization = internalMutation({
  args: { orgId: v.id("organizations") },
  returns: v.object({ disabled: v.boolean() }),
  handler: async (ctx, { orgId }) => {
    const entitlement = await ctx.db
      .query("entitlements")
      .withIndex("by_orgId_key", (q) =>
        q.eq("orgId", orgId).eq("key", PROCUREMENT_ENTITLEMENT),
      )
      .unique();
    if (entitlement === null || !entitlement.enabled)
      return { disabled: false };
    await ctx.db.patch("entitlements", entitlement._id, { enabled: false });
    return { disabled: true };
  },
});

/** Give one member a Purchasing role through their active membership. */
export const assignMemberRole = internalMutation({
  args: {
    orgId: v.id("organizations"),
    userId: v.id("users"),
    role: v.union(
      v.literal("PROCUREMENT_REQUESTER"),
      v.literal("PROCUREMENT_APPROVER"),
      v.literal("PROCUREMENT_BUYER"),
      v.literal("PROCUREMENT_RECEIVER"),
      v.literal("PROCUREMENT_FINANCE"),
    ),
  },
  returns: v.object({ assigned: v.boolean() }),
  handler: async (ctx, { orgId, userId, role }) => {
    const membership = await ctx.db
      .query("memberships")
      .withIndex("by_orgId_status_userId", (q) =>
        q.eq("orgId", orgId).eq("status", "ACTIVE").eq("userId", userId),
      )
      .first();
    if (membership === null)
      throw new Error(
        "The user has no active membership in this organization.",
      );
    const roleId = await ensureRole(ctx, orgId, role);
    const existing = await ctx.db
      .query("membershipRoles")
      .withIndex("by_orgId_membershipId_roleId", (q) =>
        q
          .eq("orgId", orgId)
          .eq("membershipId", membership._id)
          .eq("roleId", roleId),
      )
      .unique();
    if (existing !== null) return { assigned: false };
    await ctx.db.insert("membershipRoles", {
      orgId,
      membershipId: membership._id,
      roleId,
      grantedAt: Date.now(),
    });
    return { assigned: true };
  },
});
