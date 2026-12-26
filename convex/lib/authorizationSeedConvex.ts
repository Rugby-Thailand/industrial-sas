import { type GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";

import { CODE } from "../model/authorization/featureRegistry";
import {
  ROLE_SPLITS,
  UNLISTED_CODE_LIMIT,
  comparableCodes,
  isBridged,
  missingMarkers,
  withMirrors,
  type RoleSplit,
} from "../model/authorization/roleSplits";
import {
  type PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION_CODES,
  STAFF_LINE_ENTITLEMENT,
} from "../model/authorization/navigationPermissions";
import type { DataModel } from "../schema";
import {
  ACCESS_PERMISSION_CODES,
  CUSTOMER_PERMISSION_CODES,
  CUSTOMER_LINE_PERMISSION_CODES,
  STAFF_LINE_PERMISSION_CODES,
  PERMISSIONS_BY_CODE,
  DEFAULT_ROLES,
  HR_ADMIN_PERMISSION_CODES,
  PERMISSION_CATALOGUE,
  PLANNER_PERMISSION_CODES,
  type PermissionDefinition,
  withoutStockRights,
} from "./permissions";

interface AuthorizationSeedResult {
  readonly permissionsInserted: number;
  readonly permissionsUpdated: number;
  readonly rolesInserted: number;
  readonly rolePermissionsInserted: number;
}

export async function seedPermissionDefinitions(
  ctx: GenericMutationCtx<DataModel>,
  definitions: readonly PermissionDefinition[],
): Promise<
  Pick<AuthorizationSeedResult, "permissionsInserted" | "permissionsUpdated">
> {
  let permissionsInserted = 0;
  let permissionsUpdated = 0;

  for (const definition of definitions) {
    const existing = await ctx.db
      .query("permissions")
      .withIndex("by_code", (query) => query.eq("code", definition.code))
      .unique();
    const fields = {
      scope: definition.scope,
      requiresStepUp: definition.requiresStepUp,
      requiresMakerChecker: definition.requiresMakerChecker,
      requiresThreshold: definition.requiresThreshold,
    };
    if (existing === null) {
      await ctx.db.insert("permissions", { code: definition.code, ...fields });
      permissionsInserted += 1;
    } else if (
      existing.scope !== fields.scope ||
      existing.requiresStepUp !== fields.requiresStepUp ||
      existing.requiresMakerChecker !== fields.requiresMakerChecker ||
      existing.requiresThreshold !== fields.requiresThreshold
    ) {
      await ctx.db.patch("permissions", existing._id, fields);
      permissionsUpdated += 1;
    }
  }

  return { permissionsInserted, permissionsUpdated };
}

/** Most roles an organization holds (`roleRules.ts` MAX_ROLES). */
const SPLIT_ROLE_LIMIT = 500;

interface SplitResult {
  readonly granted: number;
  readonly marked: number;
  /** False when the organization has more roles than one run covers. */
  readonly complete: boolean;
}

/** More than any role can use: one past `ROLE_PERMISSION_LIMIT` grants nothing. */
const ROLE_ROW_LIMIT = 500;

/**
 * Every role of the organization still on a split's bridge that holds its
 * source code gets the codes that grant used to include, and is marked
 * split. The source stays. A role already split keeps its cells as an
 * administrator saved them. Idempotent.
 *
 * A split role that stores a mirrored source without all of its targets was
 * saved by the version before the split, as a full grant, so it gets the
 * targets back. This version stores the source only beside all of them.
 */
export async function splitRoleGrants(
  ctx: GenericMutationCtx<DataModel>,
  orgId: GenericId<"organizations">,
  splits: readonly RoleSplit[] = ROLE_SPLITS,
): Promise<SplitResult> {
  const now = Date.now();
  let granted = 0;
  let marked = 0;
  let complete = true;
  for (const split of splits) {
    await seedPermissionDefinitions(
      ctx,
      split.targets.map((code) => PERMISSIONS_BY_CODE.get(code)!),
    );
    const sourceGrants = await ctx.db
      .query("rolePermissions")
      .withIndex("by_orgId_permissionCode", (q) =>
        q.eq("orgId", orgId).eq("permissionCode", split.source),
      )
      .take(SPLIT_ROLE_LIMIT + 1);
    if (sourceGrants.length > SPLIT_ROLE_LIMIT) complete = false;
    for (const roleId of new Set(
      sourceGrants.slice(0, SPLIT_ROLE_LIMIT).map((row) => row.roleId),
    )) {
      const role = await ctx.db.get("roles", roleId);
      if (role === null || role.orgId !== orgId) continue;
      const bridged = isBridged(role, split);
      if (!bridged && split.mirrored !== true) continue;
      const rows = await ctx.db
        .query("rolePermissions")
        .withIndex("by_orgId_roleId_permissionCode", (q) =>
          q.eq("orgId", orgId).eq("roleId", roleId),
        )
        .take(ROLE_ROW_LIMIT);
      const stored = new Set(rows.map((row) => row.permissionCode));
      for (const permissionCode of split.targets) {
        if (stored.has(permissionCode)) continue;
        await ctx.db.insert("rolePermissions", {
          orgId,
          roleId,
          permissionCode,
        });
        granted += 1;
      }
      if (!bridged) continue;
      await ctx.db.patch("roles", roleId, { [split.marker]: now });
      marked += 1;
    }
  }
  return { granted, marked, complete };
}

/**
 * Inserts the permission catalogue and any missing default role, then gives
 * every bridged role the codes of its splits, so every role compares against
 * the current defaults.
 */
export async function seedAuthorizationForOrganization(
  ctx: GenericMutationCtx<DataModel>,
  orgId: GenericId<"organizations">,
): Promise<AuthorizationSeedResult> {
  const permissions = await seedPermissionDefinitions(
    ctx,
    PERMISSION_CATALOGUE,
  );
  let rolesInserted = 0;
  let rolePermissionsInserted = 0;

  for (const definition of DEFAULT_ROLES) {
    const existing = await ctx.db
      .query("roles")
      .withIndex("by_orgId_key", (query) =>
        query.eq("orgId", orgId).eq("key", definition.key),
      )
      .unique();
    if (existing !== null) continue;

    const roleId = await ctx.db.insert("roles", {
      orgId,
      key: definition.key,
      name: definition.name,
      description: definition.description,
      status: "ACTIVE",
      seeded: true,
      ...missingMarkers(Date.now()),
    });
    rolesInserted += 1;
    for (const permissionCode of withMirrors(definition.permissionCodes)) {
      await ctx.db.insert("rolePermissions", {
        orgId,
        roleId,
        permissionCode,
      });
      rolePermissionsInserted += 1;
    }
  }
  await splitRoleGrants(ctx, orgId);

  return {
    ...permissions,
    rolesInserted,
    rolePermissionsInserted,
  };
}

type HrRoleUpgrade = "UPGRADED" | "CURRENT" | "CUSTOMIZED" | "MISSING";

interface HrProvisioningResult extends AuthorizationSeedResult {
  /** What happened to the existing organization administrator role. */
  readonly orgAdmin: HrRoleUpgrade;
  readonly hrPermissionsAdded: number;
}

/**
 * Idempotent HR provisioning for an organization created before HR existed.
 *
 * Inserts the permission catalogue and any missing default roles (including
 * the HR roles), then upgrades ORG_ADMIN only when it is still the untouched
 * seeded planner role: a seeded, active role whose grants are exactly the
 * planner cells and the Access page. A role an organization customized is
 * reported, never silently broadened. Warehouse managers get no HR codes.
 */
export async function provisionHrForOrganization(
  ctx: GenericMutationCtx<DataModel>,
  orgId: GenericId<"organizations">,
): Promise<HrProvisioningResult> {
  const seeded = await seedAuthorizationForOrganization(ctx, orgId);
  const role = await ctx.db
    .query("roles")
    .withIndex("by_orgId_key", (query) =>
      query.eq("orgId", orgId).eq("key", "ORG_ADMIN"),
    )
    .unique();
  if (role === null)
    return { ...seeded, orgAdmin: "MISSING", hrPermissionsAdded: 0 };
  const grants = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_roleId_permissionCode", (query) =>
      query.eq("orgId", orgId).eq("roleId", role._id),
    )
    .take(200);
  const codes = new Set(
    comparableCodes(
      withoutStockRights(grants.map((grant) => grant.permissionCode)),
    ),
  );
  const planner = [...PLANNER_PERMISSION_CODES, ...ACCESS_PERMISSION_CODES];
  const target = [...planner, ...HR_ADMIN_PERMISSION_CODES];
  // The customer cells affect CURRENT recognition only.
  const currentSize = CUSTOMER_PERMISSION_CODES.every((code) => codes.has(code))
    ? codes.size - CUSTOMER_PERMISSION_CODES.length
    : codes.size;
  if (
    target.every((code) => codes.has(code)) &&
    (currentSize === target.length ||
      (currentSize === target.length + 2 &&
        codes.has("aiUsage.read") &&
        codes.has("aiUsage.configure")))
  )
    return { ...seeded, orgAdmin: "CURRENT", hrPermissionsAdded: 0 };
  const legacyDefault =
    role.seeded &&
    role.status === "ACTIVE" &&
    codes.size === planner.length &&
    planner.every((code) => codes.has(code));
  if (!legacyDefault)
    return { ...seeded, orgAdmin: "CUSTOMIZED", hrPermissionsAdded: 0 };
  for (const permissionCode of withMirrors(HR_ADMIN_PERMISSION_CODES))
    await ctx.db.insert("rolePermissions", {
      orgId,
      roleId: role._id,
      permissionCode,
    });
  // The upgraded role now holds the explicit codes, so it leaves the bridges.
  const markers = missingMarkers(Date.now(), role);
  if (Object.keys(markers).length > 0)
    await ctx.db.patch("roles", role._id, { ...markers });
  return {
    ...seeded,
    orgAdmin: "UPGRADED",
    hrPermissionsAdded: HR_ADMIN_PERMISSION_CODES.length,
  };
}

/**
 * Provision only after the module is enabled. Both opt-ins recognize one
 * another's grants, so enabling them in either order keeps a seeded admin
 * eligible. No custom role or existing organization is upgraded on deploy.
 */
export async function grantModuleToOrgAdmin(
  ctx: GenericMutationCtx<DataModel>,
  orgId: GenericId<"organizations">,
  module: typeof PROCUREMENT_ENTITLEMENT | typeof STAFF_LINE_ENTITLEMENT,
) {
  const entitlement = await ctx.db
    .query("entitlements")
    .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", module))
    .unique();
  if (!entitlement?.enabled) throw new Error("ENTITLEMENT_DISABLED");
  const purchasing = [
    ...PROCUREMENT_PERMISSION_CODES,
    CODE.purchaseRequestsOwn.create,
    CODE.purchaseRequestsOwn.update,
  ];
  const codes =
    module === STAFF_LINE_ENTITLEMENT
      ? STAFF_LINE_PERMISSION_CODES
      : purchasing;
  await seedPermissionDefinitions(
    ctx,
    codes.map((code) => PERMISSIONS_BY_CODE.get(code)!),
  );
  // Compare against today's defaults, which list the codes of every split.
  await splitRoleGrants(ctx, orgId);
  const admin = await ctx.db
    .query("roles")
    .withIndex("by_orgId_key", (q) =>
      q.eq("orgId", orgId).eq("key", "ORG_ADMIN"),
    )
    .unique();
  if (admin === null) return { orgAdmin: "missing" as const, added: 0 };
  if (!admin.seeded || admin.status !== "ACTIVE")
    return { orgAdmin: "customized" as const, added: 0 };
  const defaultCodes = DEFAULT_ROLES.find(
    (role) => role.key === "ORG_ADMIN",
  )!.permissionCodes;
  const allowedCodes = new Set([
    ...defaultCodes,
    ...CUSTOMER_LINE_PERMISSION_CODES,
    ...purchasing,
    ...STAFF_LINE_PERMISSION_CODES,
  ]);
  const grants = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_roleId_permissionCode", (q) =>
      q.eq("orgId", orgId).eq("roleId", admin._id),
    )
    .take(allowedCodes.size + UNLISTED_CODE_LIMIT + 1);
  const current = new Set(
    comparableCodes(grants.map((row) => row.permissionCode)),
  );
  if (
    !withoutStockRights(defaultCodes).every((code) => current.has(code)) ||
    [...current].some((code) => !allowedCodes.has(code))
  )
    return { orgAdmin: "customized" as const, added: 0 };
  let added = 0;
  for (const permissionCode of codes) {
    if (current.has(permissionCode)) continue;
    await ctx.db.insert("rolePermissions", {
      orgId,
      roleId: admin._id,
      permissionCode,
    });
    added += 1;
  }
  return {
    orgAdmin: added > 0 ? ("upgraded" as const) : ("current" as const),
    added,
  };
}
