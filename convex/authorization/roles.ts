/**
 * The Access page API (Q1): roles built from the feature grid, member role
 * assignments, the second-administrator approvals (Q4), access history, and
 * the operator-only feature switches (Q8). Every write refuses self-escalation,
 * keeps at least one effective active access administrator (Q6), and writes
 * an audit row with the cells before and after (E4.2).
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { administratorRemains } from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  FEATURE_CELLS,
  ROLLOUT_SWITCHES,
} from "../model/authorization/featureRegistry";
import { ACCESS_PERMISSION } from "../model/authorization/navigationPermissions";
import { sensitiveCodesAmong } from "../model/authorization/rolePermissionRollout";
import {
  HOME_ELIGIBILITY_PERMISSIONS,
  HOME_ENTITLEMENTS_BY_PERMISSION,
} from "../model/home/quickMenu";
import {
  actorHolds,
  applyApproval,
  confirmArg,
  createCustomRole,
  editableRole,
  expiry,
  historyFor,
  historyRow,
  HISTORY_LIMIT,
  isOutcome,
  pendingByRole,
  planOf,
  requestApproval,
  sensitiveRoute,
  writeRoleCodes,
} from "./roleChanges";
import {
  administrators,
  applied,
  auditAccessChange,
  checkSelection,
  codesText,
  listOrgRoles,
  membershipRoleRows,
  nameTaken,
  normalizeRoleText,
  onceForRequest,
  pendingApprovals,
  refuse,
  roleCodes,
  roleHolders,
  roleWriteOutcome,
  switchedOffKeys,
} from "./roleRules";

const ROLES_READ = ACCESS_PERMISSION.rolesRead;
const ROLES_MANAGE = ACCESS_PERMISSION.rolesManage;
const ACCESS_SWITCH = "access.roles";
const TENANT_CODES = FEATURE_CELLS.map(({ code }) => code);

const readAccess = {
  permissionCode: ROLES_READ,
  featureSwitchKey: ACCESS_SWITCH,
  returns: v.any(),
} as const;
const manageAccess = {
  permissionCode: ROLES_MANAGE,
  featureSwitchKey: ACCESS_SWITCH,
  returns: roleWriteOutcome,
} as const;

type RoleId = Doc<"roles">["_id"];

/* Reads ------------------------------------------------------------------ */

/** What every screen and menu reads, in O(roles held) (E4.5). */
export const getMyEffectiveGrants = queryWithOrg({
  args: {},
  anyPermissionCodes: HOME_ELIGIBILITY_PERMISSIONS,
  entitlementKeyByPermission: HOME_ENTITLEMENTS_BY_PERMISSION,
  returns: v.object({
    permissionMode: v.union(
      v.literal("legacy"),
      v.literal("shadow"),
      v.literal("granular"),
    ),
    grantedCodes: v.array(v.string()),
    switchedOffKeys: v.array(v.string()),
    singleAdminOrg: v.boolean(),
    canManageAccess: v.boolean(),
  }),
  target: { table: "roles" },
  handler: async (ctx) => {
    const grantedCodes = await grantedPermissionsAmong(ctx, TENANT_CODES);
    const off = await switchedOffKeys(ctx.tenantDb);
    const readsAccess =
      grantedCodes.includes(ROLES_READ) || grantedCodes.includes(ROLES_MANAGE);
    return {
      permissionMode: ctx.tenant.organization.permissionMode ?? "legacy",
      grantedCodes: [...grantedCodes].sort(),
      switchedOffKeys: off,
      singleAdminOrg: readsAccess
        ? (await administrators(ctx, Date.now())).size <= 1
        : false,
      canManageAccess:
        grantedCodes.includes(ROLES_MANAGE) && !off.includes(ACCESS_SWITCH),
    };
  },
});

export const listRoles = queryWithOrg({
  ...readAccess,
  args: {},
  target: { table: "roles" },
  handler: async (ctx) => {
    const now = Date.now();
    const [{ rows, complete }, pending, off, admins] = await Promise.all([
      listOrgRoles(ctx.tenantDb),
      pendingApprovals(ctx.tenantDb, now),
      switchedOffKeys(ctx.tenantDb),
      administrators(ctx, now),
    ]);
    const { edits } = pendingByRole(pending.rows);
    const roles = await Promise.all(
      rows.map(async (role) => ({
        _id: role._id,
        key: role.key,
        name: role.name,
        description: role.description ?? null,
        status: role.status,
        seeded: role.seeded,
        memberCount: (await roleHolders(ctx.tenantDb, role._id)).length,
        permissionCodes: await roleCodes(ctx.tenantDb, role._id),
        pendingAddedCodes: [...(edits.get(role._id) ?? [])].sort(),
      })),
    );
    return {
      roles,
      complete,
      switchedOffKeys: off,
      singleAdminOrg: admins.size <= 1,
    };
  },
});

export const getRole = queryWithOrg({
  ...readAccess,
  args: { roleId: v.string() },
  target: { table: "roles", id: (args) => args.roleId },
  handler: async (ctx, args) => {
    const role = await ctx.tenantDb.get<Doc<"roles">>("roles", args.roleId);
    if (role === null) return { ok: false as const, code: "ROLE_NOT_FOUND" };
    const now = Date.now();
    const [holders, permissionCodes, approvals, history] = await Promise.all([
      roleHolders(ctx.tenantDb, role._id),
      roleCodes(ctx.tenantDb, role._id),
      ctx.tenantDb
        .byIndex<Doc<"roleChangeApprovals">>(
          "roleChangeApprovals",
          "by_orgId_roleId_status",
          [
            { field: "roleId", value: role._id },
            { field: "status", value: "PENDING" },
          ],
        )
        .take(50),
      historyFor(ctx, "roles", role._id),
    ]);
    return {
      ok: true as const,
      role,
      memberCount: holders.length,
      permissionCodes,
      pendingApprovals: approvals.filter((row) => row.expiresAt > now),
      recentHistory: history.map(historyRow),
    };
  },
});

export const listMembers = queryWithOrg({
  ...readAccess,
  args: {},
  target: { table: "memberships" },
  handler: async (ctx) => {
    const now = Date.now();
    const [memberships, roles, pending, admins] = await Promise.all([
      ctx.tenantDb
        .byIndex<Doc<"memberships">>(
          "memberships",
          "by_orgId_status_userId",
          [],
        )
        .take(100),
      listOrgRoles(ctx.tenantDb),
      pendingApprovals(ctx.tenantDb, now),
      administrators(ctx, now),
    ]);
    const { assignments } = pendingByRole(pending.rows);
    const members = await Promise.all(
      memberships.map(async (membership) => {
        const scope =
          membership.scopeMode === "ORG_WIDE"
            ? []
            : await ctx.tenantDb
                .byIndex<Doc<"membershipWarehouses">>(
                  "membershipWarehouses",
                  "by_orgId_membershipId_warehouseId",
                  [{ field: "membershipId", value: membership._id }],
                )
                .take(100);
        const warehouses = (
          await Promise.all(
            scope.map((row) =>
              ctx.tenantDb.get<Doc<"warehouses">>(
                "warehouses",
                row.warehouseId,
              ),
            ),
          )
        ).flatMap((warehouse) =>
          warehouse === null
            ? []
            : [
                {
                  warehouseId: warehouse._id,
                  code: warehouse.code,
                  name: warehouse.name,
                },
              ],
        );
        return {
          membershipId: membership._id,
          userId: membership.userId,
          displayName: (await ctx.members.displayName(membership.userId)) ?? "",
          status: membership.status,
          isSelf: membership._id === ctx.tenant.membership._id,
          scopeMode: membership.scopeMode,
          warehouses,
          roleIds: (await membershipRoleRows(ctx.tenantDb, membership._id)).map(
            (row) => row.roleId,
          ),
          pendingRoleIds: [...(assignments.get(membership._id) ?? [])],
        };
      }),
    );
    return {
      members,
      complete: memberships.length < 100,
      roles: roles.rows
        .filter((role) => role.status === "ACTIVE")
        .map((role) => ({
          _id: role._id,
          name: role.name,
          seeded: role.seeded,
        })),
      singleAdminOrg: admins.size <= 1,
    };
  },
});

export const listPendingApprovals = queryWithOrg({
  ...readAccess,
  args: {},
  target: { table: "roleChangeApprovals" },
  handler: async (ctx) => {
    const now = Date.now();
    const pending = await pendingApprovals(ctx.tenantDb, now);
    const [canManage] = await grantedPermissionsAmong(ctx, [ROLES_MANAGE]);
    const actor = ctx.tenant.actor._id;
    const approvals = await Promise.all(
      pending.rows.map(async (row) => {
        const role = await ctx.tenantDb.get<Doc<"roles">>("roles", row.roleId);
        const target =
          row.targetMembershipId === undefined
            ? null
            : await ctx.tenantDb.get<Doc<"memberships">>(
                "memberships",
                row.targetMembershipId,
              );
        return {
          _id: row._id,
          kind: row.kind,
          roleId: row.roleId,
          roleName: role?.name ?? "",
          targetMembershipId: row.targetMembershipId ?? null,
          targetMemberName:
            target === null
              ? null
              : ((await ctx.members.displayName(target.userId)) ?? ""),
          requestedByUserId: row.requestedByUserId,
          requestedByName:
            (await ctx.members.displayName(row.requestedByUserId)) ?? "",
          requestedAt: row.requestedAt,
          expiresAt: row.expiresAt,
          status: row.status,
          addedCodes: row.addedCodes,
          canApprove:
            canManage !== undefined && row.requestedByUserId !== actor,
        };
      }),
    );
    return { approvals };
  },
});

export const listAccessHistory = queryWithOrg({
  ...readAccess,
  args: {},
  target: { table: "auditEvents" },
  handler: async (ctx) => {
    const rows = (
      await Promise.all(
        (
          [
            "roles",
            "memberships",
            "roleChangeApprovals",
            "featureSwitches",
          ] as const
        ).map((table) => historyFor(ctx, table, undefined)),
      )
    )
      .flat()
      // Authorization rows of reads and refusals carry no change.
      .filter((row) => row.changes !== undefined || row.severity !== undefined)
      .sort((left, right) => right.occurredAt - left.occurredAt)
      .slice(0, HISTORY_LIMIT);
    return { events: rows.map(historyRow) };
  },
});

/* Writes ----------------------------------------------------------------- */

export const createRole = mutationWithOrg({
  ...manageAccess,
  args: {
    requestId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    permissionCodes: v.array(v.string()),
    ...confirmArg,
  },
  target: { table: "roles" },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.role.create", args, () =>
      createCustomRole(ctx, args),
    ),
});

export const duplicateRole = mutationWithOrg({
  ...manageAccess,
  args: {
    requestId: v.string(),
    sourceRoleId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    ...confirmArg,
  },
  target: { table: "roles", id: (args) => args.sourceRoleId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.role.duplicate", args, async () => {
      const source = await ctx.tenantDb.get<Doc<"roles">>(
        "roles",
        args.sourceRoleId,
      );
      if (source === null) return refuse("ROLE_NOT_FOUND", "sourceRoleId");
      return createCustomRole(ctx, {
        name: args.name,
        ...(args.description === undefined
          ? source.description === undefined
            ? {}
            : { description: source.description }
          : { description: args.description }),
        permissionCodes: await roleCodes(ctx.tenantDb, source._id),
        ...(args.confirmSingleAdmin === undefined
          ? {}
          : { confirmSingleAdmin: args.confirmSingleAdmin }),
        sourceRoleId: source._id,
      });
    }),
});

export const updateRoleCells = mutationWithOrg({
  ...manageAccess,
  args: {
    requestId: v.string(),
    roleId: v.string(),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    permissionCodes: v.array(v.string()),
    ...confirmArg,
  },
  target: { table: "roles", id: (args) => args.roleId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.role.update", args, async () => {
      const role = await editableRole(ctx, args.roleId);
      if (isOutcome(role)) return role;
      const text = normalizeRoleText(args);
      if (!text.ok) return text;
      const selection = checkSelection(args.permissionCodes);
      if (selection !== null) return selection;
      if (
        text.name !== undefined &&
        (await nameTaken(ctx.tenantDb, text.name, role._id))
      )
        return refuse("ROLE_NAME_TAKEN", "name");

      const before = await roleCodes(ctx.tenantDb, role._id);
      const added = args.permissionCodes.filter(
        (code) => !before.includes(code),
      );
      const removed = before.filter(
        (code) => !args.permissionCodes.includes(code),
      );
      // Q6: nobody raises their own access; removing one's own grants is fine.
      if (added.length > 0 && (await actorHolds(ctx, role._id)))
        return refuse("SELF_ESCALATION", "permissionCodes");
      const plan = await planOf(ctx);
      if (
        removed.includes(ROLES_MANAGE) &&
        !administratorRemains(plan.admins, (_, roleId) => roleId !== role._id)
      )
        return refuse("LAST_ACCESS_ADMINISTRATOR", "permissionCodes");
      const sensitive = sensitiveCodesAmong(added);
      const route = sensitiveRoute(plan, sensitive, args.confirmSingleAdmin);
      if (typeof route === "object") return route;

      const after =
        route === "PENDING"
          ? args.permissionCodes.filter((code) => !sensitive.includes(code))
          : [...args.permissionCodes];
      // Without its pending sensitive cells, the rest must still save.
      const remaining = checkSelection(after);
      if (remaining !== null) return remaining;
      await writeRoleCodes(ctx, role._id, before, after);
      const patch = {
        ...(text.name === undefined ? {} : { name: text.name }),
        ...(text.description === undefined
          ? {}
          : { description: text.description }),
      };
      if (Object.keys(patch).length > 0)
        await ctx.tenantDb.patch("roles", role._id, patch);
      await auditAccessChange(ctx, {
        action: "access.role.update",
        entityTable: "roles",
        entityId: role._id,
        changes: [
          ...(text.name === undefined || text.name === role.name
            ? []
            : [{ field: "name", from: role.name, to: text.name }]),
          ...(text.description === undefined ||
          text.description === (role.description ?? "")
            ? []
            : [
                {
                  field: "description",
                  from: role.description ?? "",
                  to: text.description,
                },
              ]),
          {
            field: "permissionCodes",
            from: codesText(before),
            to: codesText(after),
          },
        ],
        ...(route === "BYPASS"
          ? { approvalBypassReason: "SINGLE_ADMIN_ORG" as const }
          : {}),
      });
      const approvalIds =
        route === "PENDING"
          ? [
              await requestApproval(ctx, plan, {
                kind: "ROLE_EDIT",
                roleId: role._id,
                addedCodes: sensitive,
              }),
            ]
          : [];
      return applied(approvalIds, role._id);
    }),
});

export const archiveRole = mutationWithOrg({
  ...manageAccess,
  args: { requestId: v.string(), roleId: v.string() },
  target: { table: "roles", id: (args) => args.roleId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.role.archive", args, async () => {
      const role = await editableRole(ctx, args.roleId);
      if (isOutcome(role)) return role;
      const plan = await planOf(ctx);
      if (
        !administratorRemains(plan.admins, (_, roleId) => roleId !== role._id)
      )
        return refuse("LAST_ACCESS_ADMINISTRATOR", "roleId");
      const holders = await roleHolders(ctx.tenantDb, role._id);
      // Holders keep their other roles; this one grants nothing once archived.
      await ctx.tenantDb.patch("roles", role._id, {
        status: "ARCHIVED" as const,
      });
      await auditAccessChange(ctx, {
        action: "access.role.archive",
        entityTable: "roles",
        entityId: role._id,
        changes: [
          { field: "status", from: "ACTIVE", to: "ARCHIVED" },
          { field: "memberCount", to: String(holders.length) },
        ],
      });
      return applied([], role._id);
    }),
});

export const assignMemberRoles = mutationWithOrg({
  ...manageAccess,
  args: {
    requestId: v.string(),
    membershipId: v.string(),
    roleIds: v.array(v.string()),
    ...confirmArg,
  },
  target: { table: "memberships", id: (args) => args.membershipId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.member.assign", args, async () => {
      const membership = await ctx.tenantDb.get<Doc<"memberships">>(
        "memberships",
        args.membershipId,
      );
      if (membership === null)
        return refuse("MEMBERSHIP_NOT_FOUND", "membershipId");
      const wanted = new Set(args.roleIds as RoleId[]);
      if (wanted.size !== args.roleIds.length)
        return refuse("DUPLICATE_ROLE", "roleIds");
      if (wanted.size > MEMBERSHIP_ROLE_LIMIT)
        return refuse("MEMBERSHIP_ROLE_LIMIT", "roleIds");
      const rows = await membershipRoleRows(ctx.tenantDb, membership._id);
      const held = new Set(rows.map((row) => row.roleId));
      const added = [...wanted].filter((roleId) => !held.has(roleId));
      const removed = rows.filter((row) => !wanted.has(row.roleId));
      if (added.length > 0 && membership._id === ctx.tenant.membership._id)
        return refuse("SELF_ESCALATION", "roleIds");

      const addedSensitive = new Map<RoleId, readonly string[]>();
      for (const roleId of added) {
        const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
        if (role === null) return refuse("ROLE_NOT_FOUND", "roleIds");
        if (role.status !== "ACTIVE") return refuse("ROLE_ARCHIVED", "roleIds");
        const sensitive = sensitiveCodesAmong(
          await roleCodes(ctx.tenantDb, role._id),
        );
        if (sensitive.length > 0) addedSensitive.set(role._id, sensitive);
      }
      const plan = await planOf(ctx);
      if (
        removed.length > 0 &&
        !administratorRemains(
          plan.admins,
          (membershipId, roleId) =>
            membershipId !== membership._id || wanted.has(roleId),
        )
      )
        return refuse("LAST_ACCESS_ADMINISTRATOR", "roleIds");
      const route = sensitiveRoute(
        plan,
        [...addedSensitive.values()].flat(),
        args.confirmSingleAdmin,
      );
      if (typeof route === "object") return route;

      for (const row of removed)
        await ctx.tenantDb.delete("membershipRoles", row._id);
      const grantedNow = added.filter(
        (roleId) => route !== "PENDING" || !addedSensitive.has(roleId),
      );
      for (const roleId of grantedNow)
        await ctx.tenantDb.insert("membershipRoles", {
          membershipId: membership._id,
          roleId,
          grantedAt: plan.now,
          grantedByUserId: ctx.tenant.actor._id,
        });
      const after = [...held].filter((roleId) => wanted.has(roleId));
      await auditAccessChange(ctx, {
        action: "access.member.assign",
        entityTable: "memberships",
        entityId: membership._id,
        changes: [
          {
            field: "roleIds",
            from: codesText(held),
            to: codesText([...after, ...grantedNow]),
          },
        ],
        ...(route === "BYPASS"
          ? { approvalBypassReason: "SINGLE_ADMIN_ORG" as const }
          : {}),
      });
      const approvalIds: string[] = [];
      if (route === "PENDING")
        for (const [roleId, codes] of addedSensitive)
          approvalIds.push(
            await requestApproval(ctx, plan, {
              kind: "ROLE_ASSIGNMENT",
              roleId,
              targetMembershipId: membership._id,
              addedCodes: codes,
            }),
          );
      return applied(approvalIds);
    }),
});

export const decideApproval = mutationWithOrg({
  ...manageAccess,
  args: {
    requestId: v.string(),
    approvalId: v.string(),
    decision: v.union(v.literal("APPROVE"), v.literal("REJECT")),
  },
  target: { table: "roleChangeApprovals", id: (args) => args.approvalId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.approval.decide", args, async () => {
      const approval = await ctx.tenantDb.get<Doc<"roleChangeApprovals">>(
        "roleChangeApprovals",
        args.approvalId,
      );
      if (approval === null) return refuse("APPROVAL_NOT_FOUND", "approvalId");
      if (approval.status !== "PENDING")
        return refuse("APPROVAL_NOT_PENDING", "approvalId");
      const now = Date.now();
      if (approval.expiresAt <= now) {
        const { patch, audit } = expiry(approval, now);
        await ctx.tenantDb.patch("roleChangeApprovals", approval._id, patch);
        await ctx.tenantDb.insert("auditEvents", audit);
        return refuse("APPROVAL_EXPIRED", "approvalId");
      }
      if (approval.requestedByUserId === ctx.tenant.actor._id)
        return refuse("SELF_APPROVAL", "approvalId");
      const changes =
        args.decision === "APPROVE" ? await applyApproval(ctx, approval) : [];
      if (isOutcome(changes)) return changes;
      const status = args.decision === "APPROVE" ? "APPROVED" : "REJECTED";
      await ctx.tenantDb.patch("roleChangeApprovals", approval._id, {
        status,
        decidedByUserId: ctx.tenant.actor._id,
        decidedAt: now,
      });
      await auditAccessChange(ctx, {
        action:
          args.decision === "APPROVE"
            ? "access.approval.approve"
            : "access.approval.reject",
        entityTable: "roleChangeApprovals",
        entityId: approval._id,
        changes: [
          { field: "status", from: "PENDING", to: status },
          { field: "requestedByUserId", to: approval.requestedByUserId },
          { field: "decidedByUserId", to: ctx.tenant.actor._id },
          { field: "addedCodes", to: codesText(approval.addedCodes) },
          ...changes,
        ],
      });
      return applied([], approval.roleId);
    }),
});

/* Operator-only and scheduled -------------------------------------------- */

const ROLLOUT_SWITCH_KEYS = new Set(ROLLOUT_SWITCHES.map(({ key }) => key));

/**
 * Only an internal operator call flips a rollout switch; tenants cannot (Q8).
 * A switch with no row is on, so nothing waits for anyone to turn it on. Turning one off
 * never touches `rolePermissions`, so grants come back as saved (E5.2).
 */
export const setFeatureSwitch = internalMutation({
  args: {
    orgId: v.id("organizations"),
    switchKey: v.string(),
    enabled: v.boolean(),
    operatorUserId: v.id("users"),
    operatorRef: v.string(),
  },
  returns: v.object({ ok: v.boolean(), code: v.optional(v.string()) }),
  handler: async (ctx, args) => {
    if (!ROLLOUT_SWITCH_KEYS.has(args.switchKey))
      return { ok: false, code: "UNKNOWN_SWITCH" };
    if ((await ctx.db.get("organizations", args.orgId)) === null)
      return { ok: false, code: "ORGANIZATION_NOT_FOUND" };
    const now = Date.now();
    const existing = await ctx.db
      .query("featureSwitches")
      .withIndex("by_orgId_switchKey", (query) =>
        query.eq("orgId", args.orgId).eq("switchKey", args.switchKey),
      )
      .first();
    const fields = {
      enabled: args.enabled,
      updatedByUserId: args.operatorUserId,
      updatedAt: now,
    };
    const switchId =
      existing === null
        ? await ctx.db.insert("featureSwitches", {
            orgId: args.orgId,
            switchKey: args.switchKey,
            ...fields,
          })
        : (await ctx.db.patch("featureSwitches", existing._id, fields),
          existing._id);
    await ctx.db.insert("auditEvents", {
      orgId: args.orgId,
      occurredAt: now,
      actorKind: "PLATFORM_SUPPORT",
      actorUserId: args.operatorUserId,
      actorPlatformRef: args.operatorRef,
      action: "access.switch.set",
      entityTable: "featureSwitches",
      entityId: switchId,
      outcome: "ALLOWED",
      requestId: `switch:${args.switchKey}:${now}`,
      changes: [
        { field: "switchKey", to: args.switchKey },
        {
          field: "enabled",
          from: existing === null ? "missing" : String(existing.enabled),
          to: String(args.enabled),
        },
      ],
    });
    return { ok: true };
  },
});

/** Bounded per transaction: 25 organizations × 50 approvals (2 writes each). */
const EXPIRE_ORG_PAGE = 25;
const EXPIRE_BATCH = 50;

async function expireDue(
  ctx: MutationCtx,
  orgId: Id<"organizations">,
  now: number,
): Promise<number> {
  const due = await ctx.db
    .query("roleChangeApprovals")
    .withIndex("by_orgId_status_expiresAt", (query) =>
      query.eq("orgId", orgId).eq("status", "PENDING").lte("expiresAt", now),
    )
    .take(EXPIRE_BATCH);
  for (const approval of due) {
    const { patch, audit } = expiry(approval, now);
    await ctx.db.patch("roleChangeApprovals", approval._id, patch);
    await ctx.db.insert("auditEvents", { orgId, ...audit });
  }
  if (due.length === EXPIRE_BATCH)
    await ctx.scheduler.runAfter(
      0,
      internal.authorization.roles.expirePendingApprovals,
      { orgId },
    );
  return due.length;
}

/**
 * Moves PENDING approvals past their 48 hours to EXPIRED, granting nothing,
 * with one audit row each. The hourly cron pages through organizations; an
 * organization with a full batch, and the next page, continue in new
 * transactions.
 */
export const expirePendingApprovals = internalMutation({
  args: {
    orgId: v.optional(v.id("organizations")),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ expired: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.orgId !== undefined) {
      const expired = await expireDue(ctx, args.orgId, now);
      return { expired, isDone: expired < EXPIRE_BATCH };
    }
    const page = await ctx.db
      .query("organizations")
      .paginate({ cursor: args.cursor ?? null, numItems: EXPIRE_ORG_PAGE });
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.authorization.roles.expirePendingApprovals,
        { cursor: page.continueCursor },
      );
    let expired = 0;
    for (const org of page.page) expired += await expireDue(ctx, org._id, now);
    return { expired, isDone: page.isDone };
  },
});
