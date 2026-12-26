/**
 * The Access page API (Q1): roles built from the feature grid, member role
 * assignments, the second-administrator approvals (Q4) and access history.
 * Every write refuses self-escalation,
 * keeps at least one effective active access administrator (Q6), and writes
 * an audit row with the cells before and after (E4.2).
 */
import { recheckMemberChat, recheckRoleChat } from "./chatAccess";
import { kickMenuSync } from "../lib/staffLineBindings";
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { administratorRemains } from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  chatLevel,
  chatTopic,
  auditOutcome,
  denialReason,
  membershipScopeMode,
  membershipStatus,
  roleChangeApprovalKind,
  roleStatus,
} from "../lib/validators";
import {
  CODE,
  FEATURE_CELLS,
  sensitiveCodesAmong,
} from "../model/authorization/featureRegistry";
import { lowerLevel, roleChatLevel } from "../model/chat/locks";
import { CHAT_TOPIC_KEYS, topicEnabled, webLevel } from "../model/chat/topics";
import {
  PROCUREMENT_ENTITLEMENT,
  STAFF_LINE_ENTITLEMENT,
  withRetiredHrAdmin,
} from "../model/authorization/navigationPermissions";
import {
  HOME_ELIGIBILITY_PERMISSIONS,
  HOME_ENTITLEMENTS_BY_PERMISSION,
} from "../model/home/quickMenu";
import { accessHistory, affectedMembers } from "./accessHistory";
import {
  actorHolds,
  applyApproval,
  approvalBlockedBy,
  approvalBlocker,
  confirmArg,
  createCustomRole,
  editableRole,
  expiry,
  isOutcome,
  pendingByRole,
  planOf,
  roleChatRows,
  requestApproval,
  sensitiveRoute,
  writeRoleCodes,
} from "./roleChanges";
import {
  administrators,
  applied,
  auditAccessChange,
  auditChange,
  changedSince,
  checkSelection,
  codesText,
  entitlementEnabled,
  fromArg,
  isStaffLineCode,
  visibleCodes,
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
} from "./roleRules";

const ROLES_READ = CODE.accessAdministration.read;
const ROLES_MANAGE = CODE.accessAdministration.update;
const TENANT_CODES = FEATURE_CELLS.map(({ code }) => code);

const readAccess = { permissionCode: ROLES_READ } as const;
const manageAccess = {
  permissionCode: ROLES_MANAGE,
  returns: roleWriteOutcome,
} as const;

type RoleId = Doc<"roles">["_id"];

/** What a screen needs to name a role: a built-in one by its key. */
const namedRole = { key: v.string(), name: v.string(), seeded: v.boolean() };
const memberRole = v.object({ _id: v.id("roles"), ...namedRole });

/* Reads ------------------------------------------------------------------ */

/** What every screen and menu reads, in O(roles held) (E4.5). */
export const getMyEffectiveGrants = queryWithOrg({
  args: {},
  anyPermissionCodes: HOME_ELIGIBILITY_PERMISSIONS,
  entitlementKeyByPermission: HOME_ENTITLEMENTS_BY_PERMISSION,
  returns: v.object({
    permissionMode: v.literal("granular"),
    switchedOffKeys: v.array(v.string()),
    grantedCodes: v.array(v.string()),
    canManageAccess: v.boolean(),
  }),
  target: { table: "roles" },
  // Clock-free so Convex can cache it: the Access page reads the
  // time-dependent single-administrator flag from `listRoles`.
  handler: async (ctx) => ({
    // Older tabs consume these two fields during the backend-first deploy.
    permissionMode: "granular" as const,
    switchedOffKeys: [],
    ...(await effectiveGrantsOf(ctx)),
  }),
});

/** The member's visible granted codes; the caller holds the Home gate. */
export async function effectiveGrantsOf(ctx: TenantFunctionContext) {
  const grantedCodes = await visibleCodes(
    ctx.tenantDb,
    await grantedPermissionsAmong(ctx, TENANT_CODES),
  );
  return {
    grantedCodes: withRetiredHrAdmin(grantedCodes).sort(),
    canManageAccess: grantedCodes.includes(ROLES_MANAGE),
  };
}

export const listRoles = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    staffLineEnabled: v.boolean(),
    /** At most one effective access administrator: a display hint only. */
    singleAdminOrg: v.boolean(),
    roles: v.array(
      v.object({
        _id: v.id("roles"),
        key: v.string(),
        name: v.string(),
        description: v.nullable(v.string()),
        status: roleStatus,
        seeded: v.boolean(),
        memberCount: v.number(),
        permissionCodes: v.array(v.string()),
        pendingAddedCodes: v.array(v.string()),
      }),
    ),
  },
  target: { table: "roles" },
  handler: async (ctx) => {
    const now = Date.now();
    const [staffLineEnabled, rows, pending, admins] = await Promise.all([
      entitlementEnabled(ctx.tenantDb, STAFF_LINE_ENTITLEMENT),
      listOrgRoles(ctx.tenantDb),
      pendingApprovals(ctx.tenantDb, now),
      administrators(ctx, now),
    ]);
    const { edits } = pendingByRole(pending);
    const roles = await Promise.all(
      rows.map(async (role) => ({
        _id: role._id,
        key: role.key,
        name: role.name,
        description: role.description ?? null,
        status: role.status,
        seeded: role.seeded,
        memberCount: (await roleHolders(ctx.tenantDb, role._id)).length,
        permissionCodes: (await roleCodes(ctx.tenantDb, role)).filter(
          (code) => staffLineEnabled || !isStaffLineCode(code),
        ),
        pendingAddedCodes: [...(edits.get(role._id) ?? [])].sort(),
      })),
    );
    return { roles, staffLineEnabled, singleAdminOrg: admins.size <= 1 };
  },
});

/** Only the selected role needs a subscription to its topic overrides. */
export const getRoleChatLevels = queryWithOrg({
  ...readAccess,
  entitlementKey: STAFF_LINE_ENTITLEMENT,
  args: { roleId: v.id("roles") },
  returns: v.array(
    v.object({ topic: chatTopic, level: chatLevel, max: chatLevel }),
  ),
  target: { table: "roles", id: (args) => args.roleId },
  handler: async (ctx, { roleId }) => {
    const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
    if (!role) return [];
    const [permissionCodes, rows, procurement] = await Promise.all([
      roleCodes(ctx.tenantDb, role),
      role.seeded ? [] : roleChatRows(ctx, roleId),
      entitlementEnabled(ctx.tenantDb, PROCUREMENT_ENTITLEMENT),
    ]);
    const levels = Object.fromEntries(
      rows.map(({ topic, level }) => [topic, level]),
    );
    return CHAT_TOPIC_KEYS.filter((topic) =>
      topicEnabled(topic, { staffLine: true, procurement }),
    ).map((topic) => ({
      topic,
      level: roleChatLevel({ permissionCodes, levels }, topic),
      max: webLevel(topic, permissionCodes),
    }));
  },
});

/** Active members come first. */
const MEMBERS_SHOWN = 100;

/** Members with warehouse scope and active role IDs. */
export const listMembers = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    members: v.array(
      v.object({
        membershipId: v.id("memberships"),
        displayName: v.string(),
        status: membershipStatus,
        isSelf: v.boolean(),
        scopeMode: membershipScopeMode,
        warehouses: v.array(
          v.object({
            warehouseId: v.id("warehouses"),
            code: v.string(),
            name: v.string(),
          }),
        ),
        roleIds: v.array(v.id("roles")),
        pendingRoleIds: v.array(v.string()),
      }),
    ),
    roles: v.array(memberRole),
    /** There are more members than this list shows. */
    more: v.boolean(),
  },
  target: { table: "memberships" },
  handler: async (ctx) => {
    const [memberships, roles, pending] = await Promise.all([
      ctx.tenantDb
        .byIndex<Doc<"memberships">>(
          "memberships",
          "by_orgId_status_userId",
          [],
        )
        .upTo(MEMBERS_SHOWN),
      listOrgRoles(ctx.tenantDb),
      pendingApprovals(ctx.tenantDb, Date.now()),
    ]);
    const activeRoles = new Map(
      roles
        .filter((role) => role.status === "ACTIVE")
        .map((role) => [
          role._id,
          {
            _id: role._id,
            key: role.key,
            name: role.name,
            seeded: role.seeded,
          },
        ]),
    );
    const { assignments } = pendingByRole(pending);
    const members = await Promise.all(
      memberships.rows.map(async (membership) => {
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
        const assignedRoles = (
          await membershipRoleRows(ctx.tenantDb, membership._id)
        )
          .map((row) => activeRoles.get(row.roleId))
          .filter((role) => role !== undefined);
        return {
          membershipId: membership._id,
          displayName: (await ctx.members.displayName(membership.userId)) ?? "",
          status: membership.status,
          isSelf: membership._id === ctx.tenant.membership._id,
          scopeMode: membership.scopeMode,
          warehouses,
          roleIds: assignedRoles.map((role) => role._id),
          pendingRoleIds: [...(assignments.get(membership._id) ?? [])],
        };
      }),
    );
    // Older tabs use this compact role lookup instead of listRoles.
    return {
      members,
      roles: [...activeRoles.values()],
      more: memberships.truncated,
    };
  },
});

/**
 * Requests still inside their 48 hours. One past its expiry is expired: it
 * is left out here and a decision on it is refused (no sweep flips it).
 */
export const listPendingApprovals = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    approvals: v.array(
      v.object({
        _id: v.id("roleChangeApprovals"),
        kind: roleChangeApprovalKind,
        /** For older tabs; the label comes from `role`. */
        roleName: v.string(),
        role: v.nullable(v.object(namedRole)),
        targetMemberName: v.nullable(v.string()),
        requestedByName: v.string(),
        expiresAt: v.number(),
        addedCodes: v.array(v.string()),
        canApprove: v.boolean(),
        blockedBy: v.nullable(approvalBlocker),
      }),
    ),
  },
  target: { table: "roleChangeApprovals" },
  handler: async (ctx) => {
    const pending = await pendingApprovals(ctx.tenantDb, Date.now());
    const [canManage] = await grantedPermissionsAmong(ctx, [ROLES_MANAGE]);
    const approvals = await Promise.all(
      pending.map(async (row) => {
        const role = await ctx.tenantDb.get<Doc<"roles">>("roles", row.roleId);
        const target =
          row.targetMembershipId === undefined
            ? null
            : await ctx.tenantDb.get<Doc<"memberships">>(
                "memberships",
                row.targetMembershipId,
              );
        const blockedBy = await approvalBlockedBy(ctx, row);
        return {
          _id: row._id,
          kind: row.kind,
          roleName: role?.name ?? "",
          role: role && {
            key: role.key,
            name: role.name,
            seeded: role.seeded,
          },
          targetMemberName:
            target === null
              ? null
              : ((await ctx.members.displayName(target.userId)) ?? ""),
          requestedByName:
            (await ctx.members.displayName(row.requestedByUserId)) ?? "",
          expiresAt: row.expiresAt,
          addedCodes: row.addedCodes,
          canApprove: canManage !== undefined && blockedBy === null,
          blockedBy,
        };
      }),
    );
    return { approvals };
  },
});

export const listAccessHistory = queryWithOrg({
  ...readAccess,
  args: {},
  returns: {
    events: v.array(
      v.object({
        _id: v.id("auditEvents"),
        occurredAt: v.number(),
        actorName: v.nullable(v.string()),
        /** The member the change is about, when it is about one. */
        memberName: v.nullable(v.string()),
        channel: v.optional(v.literal("LINE")),
        action: v.string(),
        entityTable: v.string(),
        entityId: v.nullable(v.string()),
        outcome: auditOutcome,
        denialReason: v.nullable(denialReason),
        requestId: v.string(),
        changes: v.array(auditChange),
      }),
    ),
  },
  target: { table: "auditEvents" },
  handler: async (ctx) => {
    const rows = await accessHistory(ctx);
    const memberOf = affectedMembers(ctx);
    const events = await Promise.all(
      rows.map(async (row) => ({
        _id: row._id,
        occurredAt: row.occurredAt,
        ...(row.channel ? { channel: row.channel } : {}),
        actorName:
          row.actorUserId === undefined
            ? null
            : await ctx.members.displayName(row.actorUserId),
        memberName: await memberOf(row),
        action: row.action,
        entityTable: row.entityTable,
        entityId: row.entityId ?? null,
        outcome: row.outcome,
        denialReason: row.denialReason ?? null,
        requestId: row.requestId,
        changes: row.changes ?? [],
      })),
    );
    return { events };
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
        permissionCodes: await roleCodes(ctx.tenantDb, source),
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
    /** The codes the page showed when the change was made. */
    fromCodes: fromArg,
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
        (await nameTaken(ctx.tenantDb, text.name, role))
      )
        return refuse("ROLE_NAME_TAKEN", "name");

      const before = await roleCodes(ctx.tenantDb, role);
      const changed = changedSince(
        args.fromCodes,
        await visibleCodes(ctx.tenantDb, before),
        "permissionCodes",
      );
      if (changed !== null) return changed;
      // Hidden grants survive unrelated edits while the module is disabled.
      const requested = [...args.permissionCodes];
      if (
        (requested.some(isStaffLineCode) || before.some(isStaffLineCode)) &&
        !(await entitlementEnabled(ctx.tenantDb, STAFF_LINE_ENTITLEMENT))
      ) {
        if (requested.some(isStaffLineCode))
          return refuse("ENTITLEMENT_DISABLED", "permissionCodes");
        requested.push(...before.filter(isStaffLineCode));
      }
      const added = requested.filter((code) => !before.includes(code));
      const removed = before.filter((code) => !requested.includes(code));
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
          ? requested.filter((code) => !sensitive.includes(code))
          : requested;
      // Without its pending sensitive cells, the rest must still save.
      const remaining = checkSelection(after);
      if (remaining !== null) return remaining;
      await writeRoleCodes(ctx, role._id, after);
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

/** One cell per command, so unrelated topic edits never overwrite each other. */
export const updateRoleChatLevels = mutationWithOrg({
  ...manageAccess,
  entitlementKey: STAFF_LINE_ENTITLEMENT,
  args: {
    requestId: v.string(),
    roleId: v.id("roles"),
    topic: chatTopic,
    level: chatLevel,
  },
  target: { table: "roles", id: (args) => args.roleId },
  handler: (ctx, args) =>
    onceForRequest(ctx, "access.role.chat", args, async () => {
      const { roleId, topic, level } = args;
      const role = await editableRole(ctx, roleId);
      if (isOutcome(role)) return role;
      const procurement = await entitlementEnabled(
        ctx.tenantDb,
        PROCUREMENT_ENTITLEMENT,
      );
      if (!topicEnabled(topic, { staffLine: true, procurement }))
        return refuse("ENTITLEMENT_DISABLED", "topic");

      const web = webLevel(topic, await roleCodes(ctx.tenantDb, role));
      if (lowerLevel(level, web) !== level)
        return refuse("CHAT_LEVEL_ABOVE_WEB_RIGHT", "level");
      const row = await ctx.tenantDb
        .byIndex<Doc<"roleChatLevels">>(
          "roleChatLevels",
          "by_orgId_roleId_topic",
          [
            { field: "roleId", value: roleId },
            { field: "topic", value: topic },
          ],
        )
        .unique();
      const before = lowerLevel(web, row?.level ?? web);
      if (level === before) return applied([], roleId);
      // Only levels below the web right are stored; back at it, the row goes.
      if (level === web || level === "askAndDo") {
        if (row) await ctx.tenantDb.delete("roleChatLevels", row._id);
      } else if (row)
        await ctx.tenantDb.patch("roleChatLevels", row._id, { level });
      else
        await ctx.tenantDb.insert("roleChatLevels", { roleId, topic, level });
      // Any level change can add or remove a menu tab.
      await recheckRoleChat(ctx.tenantDb, roleId);
      await kickMenuSync(ctx.scheduler, ctx.tenantDb);
      await auditAccessChange(ctx, {
        action: "access.role.chat",
        entityTable: "roles",
        entityId: roleId,
        changes: [{ field: `chat.${topic}`, from: before, to: level }],
      });
      return applied([], roleId);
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
      await recheckRoleChat(ctx.tenantDb, role._id);
      await kickMenuSync(ctx.scheduler, ctx.tenantDb);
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
    /** The roles the page showed when the change was made. */
    fromRoleIds: fromArg,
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
      const heldRoles = await Promise.all(
        [...held].map((id) => ctx.tenantDb.get<Doc<"roles">>("roles", id)),
      );
      // The page lists active roles only.
      const changed = changedSince(
        args.fromRoleIds,
        heldRoles.flatMap((role) =>
          role?.status === "ACTIVE" ? [role._id] : [],
        ),
        "roleIds",
      );
      if (changed !== null) return changed;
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
          await roleCodes(ctx.tenantDb, role),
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
      if (removed.length || grantedNow.length) {
        await recheckMemberChat(ctx.tenantDb, membership._id);
        await kickMenuSync(ctx.scheduler, ctx.tenantDb);
      }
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
