/**
 * Moving organizations to the grid's own codes (E7.1–E7.3). The backfill
 * gives every role the cells its current codes already allow; the shadow
 * comparison checks every active member × split gate; the mode command
 * refuses `granular` while any difference remains and rolls back to
 * `legacy` in one step without touching saved grants. Operator-only.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { membershipEffective } from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { seedPermissionDefinitions } from "../lib/authorizationSeedConvex";
import { PERMISSIONS_BY_CODE } from "../lib/permissions";
import { permissionMode } from "../lib/validators";
import { ROLLOUT_SWITCHES } from "../model/authorization/featureRegistry";
import {
  GRANULAR_PERMISSION_CODES,
  PROCUREMENT_ENTITLEMENT,
} from "../model/authorization/navigationPermissions";
import {
  ORG_ADMIN_ROLE_KEY,
  SPLIT_GATES,
  backfillAdditions,
  compareSplitGates,
  type ShadowGateDifference,
} from "../model/authorization/rolePermissionRollout";

const MAX_ROLES = 500;
const MAX_MEMBERS = 1000;
const MAX_LIVE_ROWS = 2000;
const LIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const ORG_BATCH = 25;

async function rolesOf(ctx: QueryCtx, orgId: Id<"organizations">) {
  return ctx.db
    .query("roles")
    .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId))
    .take(MAX_ROLES);
}

async function codesOf(
  ctx: QueryCtx,
  orgId: Id<"organizations">,
  roleId: Id<"roles">,
): Promise<string[]> {
  const rows = await ctx.db
    .query("rolePermissions")
    .withIndex("by_orgId_roleId_permissionCode", (q) =>
      q.eq("orgId", orgId).eq("roleId", roleId),
    )
    .take(200);
  return rows.map((row) => row.permissionCode);
}

async function entitled(
  ctx: QueryCtx,
  orgId: Id<"organizations">,
  key: string,
): Promise<boolean> {
  const row = await ctx.db
    .query("entitlements")
    .withIndex("by_orgId_key", (q) => q.eq("orgId", orgId).eq("key", key))
    .unique();
  return row?.enabled === true;
}

const backfillResult = v.object({
  orgId: v.id("organizations"),
  rolesChanged: v.number(),
  codesAdded: v.number(),
  roles: v.array(
    v.object({
      roleId: v.id("roles"),
      key: v.string(),
      added: v.array(v.string()),
    }),
  ),
});

async function backfillOrganization(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  dryRun: boolean,
) {
  const procurementEnabled = await entitled(
    ctx,
    orgId,
    PROCUREMENT_ENTITLEMENT,
  );
  const changed: { roleId: Id<"roles">; key: string; added: string[] }[] = [];
  const now = Date.now();
  for (const role of await rolesOf(ctx, orgId)) {
    const before = await codesOf(ctx, orgId, role._id);
    const added = [
      ...backfillAdditions({
        held: before,
        seededOrgAdmin: role.seeded && role.key === ORG_ADMIN_ROLE_KEY,
        procurementEnabled,
      }),
    ];
    if (added.length === 0) continue;
    changed.push({ roleId: role._id, key: role.key, added });
    if (dryRun) continue;
    // Existing access, so even Permanent Delete skips approval (E7.1).
    for (const permissionCode of added)
      await ctx.db.insert("rolePermissions", {
        orgId,
        roleId: role._id,
        permissionCode,
      });
    await ctx.db.insert("auditEvents", {
      orgId,
      occurredAt: now,
      actorKind: "SYSTEM",
      actorPlatformRef: "role-permissions-backfill",
      action: "access.role.backfill",
      entityTable: "roles",
      entityId: role._id,
      outcome: "ALLOWED",
      requestId: `backfill:${role._id}`,
      changes: [
        {
          field: "permissionCodes",
          from: [...before].sort().join(","),
          to: [...before, ...added].sort().join(","),
        },
      ],
    });
  }
  return {
    orgId,
    rolesChanged: changed.length,
    codesAdded: changed.reduce((sum, role) => sum + role.added.length, 0),
    roles: changed,
  };
}

/**
 * Idempotent: adds codes, never removes them, and a second run writes
 * nothing. Pass `orgId` for one organization, or page through all with
 * `cursor`. `dryRun` reports the additions without writing.
 */
export const backfillGranularPermissions = internalMutation({
  args: {
    orgId: v.optional(v.id("organizations")),
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    organizations: v.array(backfillResult),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    if (!dryRun)
      await seedPermissionDefinitions(
        ctx,
        GRANULAR_PERMISSION_CODES.map((code) => PERMISSIONS_BY_CODE.get(code)!),
      );
    if (args.orgId !== undefined)
      return {
        organizations: [await backfillOrganization(ctx, args.orgId, dryRun)],
        isDone: true,
        continueCursor: "",
      };
    const page = await ctx.db
      .query("organizations")
      .withIndex("by_clerkOrganizationId")
      .paginate({ cursor: args.cursor ?? null, numItems: ORG_BATCH });
    const organizations = [];
    for (const org of page.page)
      organizations.push(await backfillOrganization(ctx, org._id, dryRun));
    return {
      organizations,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export interface ShadowReport {
  readonly orgId: Id<"organizations">;
  readonly members: number;
  readonly comparisons: number;
  readonly differenceCount: number;
  readonly differences: (ShadowGateDifference & {
    readonly membershipId: Id<"memberships">;
    readonly userId: Id<"users">;
  })[];
  readonly liveDifferences: number;
  readonly complete: boolean;
}

/**
 * Legacy against granular decisions for every active member and split gate
 * (E7.2), plus the live mutation differences shadow mode audited since
 * `liveSince` (default: the last 7 days).
 */
async function shadowReport(
  ctx: QueryCtx,
  orgId: Id<"organizations">,
  liveSince: number,
): Promise<ShadowReport> {
  const now = Date.now();
  const switches = await Promise.all(
    ROLLOUT_SWITCHES.map(async ({ key }) => {
      const row = await ctx.db
        .query("featureSwitches")
        .withIndex("by_orgId_switchKey", (q) =>
          q.eq("orgId", orgId).eq("switchKey", key),
        )
        .first();
      // A missing row is on, matching the evaluator.
      return row === null || row.enabled === true ? key : null;
    }),
  );
  const switchesOn = new Set(switches.filter((key) => key !== null));
  const entitlementKeys = [
    ...new Set(SPLIT_GATES.flatMap((gate) => gate.entitlementKey ?? [])),
  ];
  const entitlementsOn = new Set<string>();
  for (const key of entitlementKeys)
    if (await entitled(ctx, orgId, key)) entitlementsOn.add(key);

  const roles = new Map<string, Doc<"roles">>(
    (await rolesOf(ctx, orgId)).map((role) => [role._id, role]),
  );
  const roleCodes = new Map<string, readonly string[]>();
  const codesFor = async (roleId: Id<"roles">) => {
    let codes = roleCodes.get(roleId);
    if (codes === undefined) {
      codes = await codesOf(ctx, orgId, roleId);
      roleCodes.set(roleId, codes);
    }
    return codes;
  };

  const memberships = await ctx.db
    .query("memberships")
    .withIndex("by_orgId_status_userId", (q) =>
      q.eq("orgId", orgId).eq("status", "ACTIVE"),
    )
    .take(MAX_MEMBERS + 1);
  const differences: ShadowReport["differences"][number][] = [];
  let members = 0;
  for (const membership of memberships.slice(0, MAX_MEMBERS)) {
    if (!membershipEffective(membership, now)) continue;
    members += 1;
    const grants = await ctx.db
      .query("membershipRoles")
      .withIndex("by_orgId_membershipId_roleId", (q) =>
        q.eq("orgId", orgId).eq("membershipId", membership._id),
      )
      .take(MEMBERSHIP_ROLE_LIMIT + 1);
    const held = new Set<string>();
    // Both sides grant nothing past the role limit, exactly as enforced.
    if (grants.length <= MEMBERSHIP_ROLE_LIMIT)
      for (const grant of grants) {
        if (roles.get(grant.roleId)?.status !== "ACTIVE") continue;
        (await codesFor(grant.roleId)).forEach((code) => held.add(code));
      }
    for (const difference of compareSplitGates({
      held,
      switchesOn,
      entitlementsOn,
    }))
      differences.push({
        ...difference,
        membershipId: membership._id,
        userId: membership.userId,
      });
  }

  const live = await ctx.db
    .query("auditEvents")
    .withIndex("by_orgId_occurredAt", (q) =>
      q.eq("orgId", orgId).gte("occurredAt", liveSince),
    )
    .order("desc")
    .take(MAX_LIVE_ROWS);
  return {
    orgId,
    members,
    comparisons: members * SPLIT_GATES.length,
    differenceCount: differences.length,
    differences,
    liveDifferences: live.filter((row) => row.shadow !== undefined).length,
    complete: memberships.length <= MAX_MEMBERS && live.length < MAX_LIVE_ROWS,
  };
}

const shadowDifferenceValidator = v.object({
  featureKey: v.string(),
  action: v.string(),
  legacyAllowed: v.boolean(),
  granularAllowed: v.boolean(),
  membershipId: v.id("memberships"),
  userId: v.id("users"),
});
const shadowReportValidator = v.object({
  orgId: v.id("organizations"),
  members: v.number(),
  comparisons: v.number(),
  differenceCount: v.number(),
  differences: v.array(shadowDifferenceValidator),
  liveDifferences: v.number(),
  complete: v.boolean(),
});

export const runShadowComparison = internalQuery({
  args: { orgId: v.id("organizations"), liveSince: v.optional(v.number()) },
  returns: shadowReportValidator,
  handler: async (ctx, args) => ({
    ...(await shadowReport(
      ctx,
      args.orgId,
      args.liveSince ?? Date.now() - LIVE_WINDOW_MS,
    )),
  }),
});

/**
 * Moves one organization between modes. `granular` is refused while the
 * comparison or the recent live shadow rows show any difference (E7.2), or
 * when the comparison could not read everything. `legacy` applies at once
 * and changes no `rolePermissions` row (E7.3).
 */
export const setOrganizationPermissionMode = internalMutation({
  args: {
    orgId: v.id("organizations"),
    mode: permissionMode,
    operatorRef: v.string(),
    liveSince: v.optional(v.number()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), from: permissionMode, to: permissionMode }),
    v.object({
      ok: v.literal(false),
      code: v.string(),
      report: v.optional(shadowReportValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const organization = await ctx.db.get("organizations", args.orgId);
    if (organization === null)
      return { ok: false as const, code: "ORGANIZATION_NOT_FOUND" };
    const from = organization.permissionMode ?? "legacy";
    if (args.mode === "granular") {
      const report = await shadowReport(
        ctx,
        args.orgId,
        args.liveSince ?? Date.now() - LIVE_WINDOW_MS,
      );
      if (!report.complete)
        return { ok: false as const, code: "SHADOW_INCOMPLETE", report };
      if (report.differenceCount > 0 || report.liveDifferences > 0)
        return { ok: false as const, code: "SHADOW_DIFFERENCES", report };
    }
    const now = Date.now();
    await ctx.db.patch("organizations", args.orgId, {
      permissionMode: args.mode,
    });
    await ctx.db.insert("auditEvents", {
      orgId: args.orgId,
      occurredAt: now,
      actorKind: "PLATFORM_SUPPORT",
      actorPlatformRef: args.operatorRef,
      action: "access.permissionMode.set",
      entityTable: "organizations",
      entityId: args.orgId,
      outcome: "ALLOWED",
      requestId: `permission-mode:${args.orgId}:${now}`,
      changes: [{ field: "permissionMode", from, to: args.mode }],
    });
    return { ok: true as const, from, to: args.mode };
  },
});
