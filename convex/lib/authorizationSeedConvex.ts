import { type GenericMutationCtx } from "convex/server";
import type { GenericId } from "convex/values";

import type { DataModel } from "../schema";
import {
  ORG_ADMIN_ROLE_KEY,
  backfillAdditions,
} from "../model/authorization/rolePermissionRollout";
import {
  CUSTOMER_PERMISSION_CODES,
  DEFAULT_ROLES,
  HR_ADMIN_PERMISSION_CODES,
  PERMISSION_CATALOGUE,
  PLANNER_PERMISSION_CODES,
  type DefaultRoleDefinition,
  type PermissionDefinition,
} from "./permissions";

/**
 * A new organization's seeded role: its default codes plus the grid cells
 * the backfill gives that role, so a new organization starts where a
 * backfilled one ends (E2.1, E7.4). Default roles hold no Purchasing code.
 */
export function seededRolePermissionCodes(
  definition: DefaultRoleDefinition,
): readonly string[] {
  return [
    ...definition.permissionCodes,
    ...backfillAdditions({
      held: definition.permissionCodes,
      seededOrgAdmin: definition.key === ORG_ADMIN_ROLE_KEY,
      procurementEnabled: false,
    }),
  ];
}

export interface AuthorizationSeedResult {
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

/**
 * Inserts the permission catalogue and any missing default role. Pass
 * `newOrganization` when the organization was just created: its roles then
 * get the grid cells too and it starts on the grid's own codes (granular).
 * Without it a role gets only its default codes, and
 * `authorization/migration:migrateAllToGranular` adds the cells.
 */
export async function seedAuthorizationForOrganization(
  ctx: GenericMutationCtx<DataModel>,
  orgId: GenericId<"organizations">,
  options: { readonly newOrganization?: boolean } = {},
): Promise<AuthorizationSeedResult> {
  const permissions = await seedPermissionDefinitions(
    ctx,
    PERMISSION_CATALOGUE,
  );
  let rolesInserted = 0;
  let rolePermissionsInserted = 0;
  if (options.newOrganization)
    await ctx.db.patch("organizations", orgId, { permissionMode: "granular" });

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
    });
    rolesInserted += 1;
    const codes = options.newOrganization
      ? seededRolePermissionCodes(definition)
      : definition.permissionCodes;
    for (const permissionCode of codes) {
      await ctx.db.insert("rolePermissions", {
        orgId,
        roleId,
        permissionCode,
      });
      rolePermissionsInserted += 1;
    }
  }

  return {
    ...permissions,
    rolesInserted,
    rolePermissionsInserted,
  };
}

export type HrRoleUpgrade = "UPGRADED" | "CURRENT" | "CUSTOMIZED" | "MISSING";

export interface HrProvisioningResult extends AuthorizationSeedResult {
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
 * legacy planner set. A role an organization customized is reported, never
 * silently broadened. Warehouse managers are never given HR codes.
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
  const codes = new Set(grants.map((grant) => grant.permissionCode));
  const target = [...PLANNER_PERMISSION_CODES, ...HR_ADMIN_PERMISSION_CODES];
  // The customer pair affects CURRENT recognition only.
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
    codes.size === PLANNER_PERMISSION_CODES.length &&
    PLANNER_PERMISSION_CODES.every((code) => codes.has(code));
  if (!legacyDefault)
    return { ...seeded, orgAdmin: "CUSTOMIZED", hrPermissionsAdded: 0 };
  let added = 0;
  for (const permissionCode of HR_ADMIN_PERMISSION_CODES) {
    await ctx.db.insert("rolePermissions", {
      orgId,
      roleId: role._id,
      permissionCode,
    });
    added += 1;
  }
  return { ...seeded, orgAdmin: "UPGRADED", hrPermissionsAdded: added };
}
