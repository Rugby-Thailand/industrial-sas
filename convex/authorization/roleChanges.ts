/**
 * The steps behind the Access page commands in `roles.ts`: role cell writes,
 * the second-administrator route (Q4), approvals and history rows.
 */
import { recheckRoleChat } from "./chatAccess";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { kickMenuSync } from "../lib/staffLineBindings";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CHAT_TOPIC_KEYS, webLevel } from "../model/chat/topics";
import { sensitiveCodesAmong } from "../model/authorization/featureRegistry";
import { missingMarkers, withMirrors } from "../model/authorization/roleSplits";
import {
  administrators,
  applied,
  auditAccessChange,
  type AuditChange,
  checkSelection,
  codesText,
  membershipRoleRows,
  visibleCodes,
  nameTaken,
  normalizeRoleText,
  refuse,
  roleCodes,
  rolePermissionRows,
  type RoleWriteOutcome,
} from "./roleRules";

type RoleId = Id<"roles">;
type MembershipId = Id<"memberships">;
/** Pending changes wait this long for a second administrator (Q4). */
export const ROLE_CHANGE_APPROVAL_TTL_MS = 48 * 60 * 60 * 1000;
export const confirmArg = { confirmSingleAdmin: v.optional(v.boolean()) };

export function pendingByRole(rows: readonly Doc<"roleChangeApprovals">[]) {
  const edits = new Map<string, Set<string>>();
  const assignments = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind === "ROLE_EDIT") {
      const codes = edits.get(row.roleId) ?? new Set();
      row.addedCodes.forEach((code) => codes.add(code));
      edits.set(row.roleId, codes);
    } else if (row.targetMembershipId !== undefined) {
      const roles = assignments.get(row.targetMembershipId) ?? new Set();
      roles.add(row.roleId);
      assignments.set(row.targetMembershipId, roles);
    }
  }
  return { edits, assignments };
}

interface ChangePlan {
  readonly admins: Awaited<ReturnType<typeof administrators>>;
  readonly now: number;
}

export async function planOf(ctx: TenantFunctionContext): Promise<ChangePlan> {
  const now = Date.now();
  return { admins: await administrators(ctx, now), now };
}

/**
 * Q4: with two or more administrators a sensitive addition waits for a
 * second one; with one, it needs typed confirmation and is applied with a
 * recorded bypass.
 */
export function sensitiveRoute(
  plan: ChangePlan,
  sensitive: readonly string[],
  confirmSingleAdmin: boolean | undefined,
): "NONE" | "PENDING" | "BYPASS" | RoleWriteOutcome {
  if (sensitive.length === 0) return "NONE";
  if (plan.admins.size >= 2) return "PENDING";
  if (confirmSingleAdmin !== true)
    return refuse("SINGLE_ADMIN_CONFIRMATION_REQUIRED", "confirmSingleAdmin");
  return "BYPASS";
}

export async function requestApproval(
  ctx: TenantFunctionContext,
  plan: ChangePlan,
  input: {
    readonly kind: "ROLE_EDIT" | "ROLE_ASSIGNMENT";
    readonly roleId: RoleId;
    readonly targetMembershipId?: MembershipId;
    readonly addedCodes: readonly string[];
  },
): Promise<string> {
  const approvalId = await ctx.tenantDb.insert("roleChangeApprovals", {
    kind: input.kind,
    roleId: input.roleId,
    ...(input.targetMembershipId === undefined
      ? {}
      : { targetMembershipId: input.targetMembershipId }),
    requestedByUserId: ctx.tenant.actor._id,
    requestedAt: plan.now,
    expiresAt: plan.now + ROLE_CHANGE_APPROVAL_TTL_MS,
    status: "PENDING" as const,
    addedCodes: [...input.addedCodes].sort(),
  });
  await auditAccessChange(ctx, {
    action: "access.approval.request",
    entityTable: "roleChangeApprovals",
    entityId: approvalId,
    changes: [
      { field: "kind", to: input.kind },
      { field: "roleId", to: input.roleId },
      ...(input.targetMembershipId === undefined
        ? []
        : [{ field: "targetMembershipId", to: input.targetMembershipId }]),
      { field: "addedCodes", to: codesText(input.addedCodes) },
      { field: "status", to: "PENDING" },
    ],
  });
  return approvalId;
}

export function roleChatRows(ctx: TenantFunctionContext, roleId: RoleId) {
  return ctx.tenantDb
    .byIndex<Doc<"roleChatLevels">>("roleChatLevels", "by_orgId_roleId_topic", [
      { field: "roleId", value: roleId },
    ])
    .all(CHAT_TOPIC_KEYS.length);
}

/**
 * Stores exactly `after`; rows outside it, unknown codes too, are deleted.
 * The saved cells are explicit, so the role leaves the bridge of every split.
 * A mirrored source stays only while `after` holds the whole split.
 */
export async function writeRoleCodes(
  ctx: TenantFunctionContext,
  roleId: RoleId,
  after: readonly string[],
) {
  const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
  const markers = role === null ? {} : missingMarkers(Date.now(), role);
  if (Object.keys(markers).length > 0)
    await ctx.tenantDb.patch("roles", roleId, { ...markers });
  const keep = new Set(withMirrors(after));
  const rows = await rolePermissionRows(ctx.tenantDb, roleId);
  for (const row of rows)
    if (!keep.has(row.permissionCode))
      await ctx.tenantDb.delete("rolePermissions", row._id);
  const before = rows.map((row) => row.permissionCode);
  const had = new Set(before);
  // Once a topic loses its web right there is no longer a lower level to store.
  const topicLost = CHAT_TOPIC_KEYS.some(
    (topic) =>
      webLevel(topic, before) !== "off" && webLevel(topic, after) === "off",
  );
  if (topicLost) {
    for (const row of await roleChatRows(ctx, roleId))
      if (webLevel(row.topic, after) === "off")
        await ctx.tenantDb.delete("roleChatLevels", row._id);
  }
  for (const code of keep)
    if (!had.has(code))
      await ctx.tenantDb.insert("rolePermissions", {
        roleId,
        permissionCode: code,
      });
  // A topic gained or lost changes holders' rich menu tabs too.
  const topicChanged = CHAT_TOPIC_KEYS.some(
    (topic) => webLevel(topic, before) !== webLevel(topic, after),
  );
  if (topicChanged) {
    await recheckRoleChat(ctx.tenantDb, roleId);
    await kickMenuSync(ctx.scheduler, ctx.tenantDb);
  }
}

/** Shared by create and duplicate: a new custom role from a full selection. */
export async function createCustomRole(
  ctx: TenantFunctionContext,
  input: {
    readonly name: string;
    readonly description?: string;
    readonly permissionCodes: readonly string[];
    readonly confirmSingleAdmin?: boolean;
    readonly sourceRoleId?: RoleId;
  },
): Promise<RoleWriteOutcome> {
  const text = normalizeRoleText(input);
  if (!text.ok) return text;
  const selection = checkSelection(input.permissionCodes);
  if (selection !== null) return selection;
  if (await nameTaken(ctx.tenantDb, text.name!))
    return refuse("ROLE_NAME_TAKEN", "name");
  const codes = await visibleCodes(ctx.tenantDb, [...input.permissionCodes]);
  if (!input.sourceRoleId && codes.length !== input.permissionCodes.length)
    return refuse("ENTITLEMENT_DISABLED", "permissionCodes");
  const plan = await planOf(ctx);
  const sensitive = sensitiveCodesAmong(codes);
  const route = sensitiveRoute(plan, sensitive, input.confirmSingleAdmin);
  if (typeof route === "object") return route;

  const now = Date.now();
  const grantedNow = codes.filter(
    (code) => route !== "PENDING" || !sensitive.includes(code),
  );
  const roleId = (await ctx.tenantDb.insert("roles", {
    key: `custom_${ctx.requestId}`,
    name: text.name!,
    ...(text.description ? { description: text.description } : {}),
    status: "ACTIVE" as const,
    seeded: false,
    ...missingMarkers(now),
  })) as RoleId;
  await writeRoleCodes(ctx, roleId, grantedNow);
  await auditAccessChange(ctx, {
    action:
      input.sourceRoleId === undefined
        ? "access.role.create"
        : "access.role.duplicate",
    entityTable: "roles",
    entityId: roleId,
    changes: [
      { field: "name", to: text.name! },
      ...(input.sourceRoleId === undefined
        ? []
        : [{ field: "sourceRoleId", to: input.sourceRoleId }]),
      { field: "permissionCodes", from: "", to: codesText(grantedNow) },
      { field: "createdAt", to: String(now) },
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
            roleId,
            addedCodes: sensitive,
          }),
        ]
      : [];
  return applied(approvalIds, roleId);
}

/** Loads a role the tenant may change: custom and active (E2.2). */
export async function editableRole(
  ctx: TenantFunctionContext,
  roleId: string,
): Promise<Doc<"roles"> | RoleWriteOutcome> {
  const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
  if (role === null) return refuse("ROLE_NOT_FOUND", "roleId");
  if (role.seeded) return refuse("ROLE_SEEDED", "roleId");
  if (role.status !== "ACTIVE") return refuse("ROLE_ARCHIVED", "roleId");
  return role;
}

export const isOutcome = (value: unknown): value is RoleWriteOutcome =>
  typeof value === "object" && value !== null && "ok" in value;

const memberHolds = async (
  ctx: TenantFunctionContext,
  membershipId: MembershipId,
  roleId: RoleId,
) =>
  (await membershipRoleRows(ctx.tenantDb, membershipId)).some(
    (row) => row.roleId === roleId,
  );

export const actorHolds = (ctx: TenantFunctionContext, roleId: RoleId) =>
  memberHolds(ctx, ctx.tenant.membership._id, roleId);

/** Why a pending change waits for another administrator than the reader. */
export const approvalBlocker = v.union(
  v.literal("SELF_APPROVAL"),
  v.literal("SELF_ESCALATION"),
  v.literal("REQUESTER_HOLDS_ROLE"),
);

/**
 * What stops this administrator approving a change, or null. The waiting
 * list shows it, and a decision checks it again.
 */
export async function approvalBlockedBy(
  ctx: TenantFunctionContext,
  approval: Doc<"roleChangeApprovals">,
): Promise<Infer<typeof approvalBlocker> | null> {
  if (approval.requestedByUserId === ctx.tenant.actor._id)
    return "SELF_APPROVAL";
  if (approval.kind === "ROLE_ASSIGNMENT")
    return approval.targetMembershipId === ctx.tenant.membership._id
      ? "SELF_ESCALATION"
      : null;
  if (await actorHolds(ctx, approval.roleId)) return "SELF_ESCALATION";
  // They did not hold it when they asked. By now it would raise their own.
  const requester = await ctx.members.get(approval.requestedByUserId);
  return requester !== null &&
    (await memberHolds(ctx, requester.membershipId, approval.roleId))
    ? "REQUESTER_HOLDS_ROLE"
    : null;
}

export async function applyApproval(
  ctx: TenantFunctionContext,
  approval: Doc<"roleChangeApprovals">,
): Promise<RoleWriteOutcome | readonly AuditChange[]> {
  const role = await ctx.tenantDb.get<Doc<"roles">>("roles", approval.roleId);
  if (role === null || role.status !== "ACTIVE")
    return refuse("ROLE_ARCHIVED", "approvalId");
  const blocker = await approvalBlockedBy(ctx, approval);
  if (blocker !== null) return refuse(blocker, "approvalId");
  if (approval.kind === "ROLE_EDIT") {
    const before = await roleCodes(ctx.tenantDb, role);
    const after = [...new Set([...before, ...approval.addedCodes])].sort();
    const selection = checkSelection(after);
    if (selection !== null) return refuse("APPROVAL_STALE", "approvalId");
    await writeRoleCodes(ctx, role._id, after);
    return [
      { field: "roleId", to: role._id },
      {
        field: "permissionCodes",
        from: codesText(before),
        to: codesText(after),
      },
    ];
  }
  const membershipId = approval.targetMembershipId;
  const membership =
    membershipId === undefined
      ? null
      : await ctx.tenantDb.get<Doc<"memberships">>("memberships", membershipId);
  if (membership === null) return refuse("MEMBERSHIP_NOT_FOUND", "approvalId");
  const rows = await membershipRoleRows(ctx.tenantDb, membership._id);
  const held = rows.map((row) => row.roleId);
  if (!held.includes(role._id)) {
    if (held.length >= MEMBERSHIP_ROLE_LIMIT)
      return refuse("MEMBERSHIP_ROLE_LIMIT", "approvalId");
    await ctx.tenantDb.insert("membershipRoles", {
      membershipId: membership._id,
      roleId: role._id,
      grantedAt: Date.now(),
      grantedByUserId: ctx.tenant.actor._id,
    });
  }
  return [
    { field: "targetMembershipId", to: membership._id },
    {
      field: "roleIds",
      from: codesText(held),
      to: codesText(new Set([...held, role._id])),
    },
  ];
}

/**
 * An expired change grants nothing and leaves one audit row. No sweep runs:
 * reads skip a request past `expiresAt`, and a decision on one records it here.
 */
export function expiry(approval: Doc<"roleChangeApprovals">, now: number) {
  return {
    patch: { status: "EXPIRED" as const, decidedAt: now },
    audit: {
      occurredAt: now,
      actorKind: "SYSTEM" as const,
      action: "access.approval.expire",
      entityTable: "roleChangeApprovals",
      entityId: approval._id,
      outcome: "ALLOWED" as const,
      requestId: `expire:${approval._id}`,
      changes: [
        { field: "status", from: "PENDING", to: "EXPIRED" },
        { field: "requestedByUserId", to: approval.requestedByUserId },
      ],
    },
  };
}
