/**
 * The steps behind the Access page commands in `roles.ts`: role cell writes,
 * the second-administrator route (Q4), approvals and history rows.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  ROLE_CHANGE_APPROVAL_TTL_MS,
  sensitiveCodesAmong,
} from "../model/authorization/rolePermissionRollout";
import {
  administrators,
  applied,
  auditAccessChange,
  checkSelection,
  codesText,
  membershipRoleRows,
  nameTaken,
  normalizeRoleText,
  refuse,
  roleCodes,
  type RoleWriteOutcome,
} from "./roleRules";

type RoleId = Id<"roles">;
type MembershipId = Id<"memberships">;
export const HISTORY_LIMIT = 50;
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

export async function historyFor(
  ctx: TenantFunctionContext,
  entityTable: string,
  entityId: string | undefined,
) {
  return ctx.tenantDb
    .byIndex<Doc<"auditEvents">>(
      "auditEvents",
      "by_orgId_entityTable_entityId_occurredAt",
      [
        { field: "entityTable", value: entityTable },
        ...(entityId === undefined
          ? []
          : [{ field: "entityId", value: entityId }]),
      ],
    )
    .take(HISTORY_LIMIT, "desc");
}

export const historyRow = (row: Doc<"auditEvents">) => ({
  _id: row._id,
  occurredAt: row.occurredAt,
  actorUserId: row.actorUserId ?? null,
  actorKind: row.actorKind,
  action: row.action,
  permissionCode: row.permissionCode ?? null,
  entityTable: row.entityTable,
  entityId: row.entityId ?? null,
  outcome: row.outcome,
  denialReason: row.denialReason ?? null,
  requestId: row.requestId,
  changes: row.changes ?? [],
  severity: row.severity ?? null,
  approvalBypassReason: row.approvalBypassReason ?? null,
});

export interface ChangePlan {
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

export async function writeRoleCodes(
  ctx: TenantFunctionContext,
  roleId: RoleId,
  before: readonly string[],
  after: readonly string[],
) {
  const keep = new Set(after);
  const had = new Set(before);
  for (const code of before)
    if (!keep.has(code)) {
      const row = await ctx.tenantDb
        .byIndex<Doc<"rolePermissions">>(
          "rolePermissions",
          "by_orgId_roleId_permissionCode",
          [
            { field: "roleId", value: roleId },
            { field: "permissionCode", value: code },
          ],
        )
        .first();
      if (row !== null) await ctx.tenantDb.delete("rolePermissions", row._id);
    }
  for (const code of after)
    if (!had.has(code))
      await ctx.tenantDb.insert("rolePermissions", {
        roleId,
        permissionCode: code,
      });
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
  const plan = await planOf(ctx);
  const sensitive = sensitiveCodesAmong(input.permissionCodes);
  const route = sensitiveRoute(plan, sensitive, input.confirmSingleAdmin);
  if (typeof route === "object") return route;

  const now = Date.now();
  const grantedNow = input.permissionCodes.filter(
    (code) => route !== "PENDING" || !sensitive.includes(code),
  );
  const roleId = (await ctx.tenantDb.insert("roles", {
    key: `custom_${ctx.requestId}`,
    name: text.name!,
    ...(text.description ? { description: text.description } : {}),
    status: "ACTIVE" as const,
    seeded: false,
  })) as RoleId;
  await writeRoleCodes(ctx, roleId, [], grantedNow);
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

export async function actorHolds(ctx: TenantFunctionContext, roleId: RoleId) {
  return (
    await membershipRoleRows(ctx.tenantDb, ctx.tenant.membership._id)
  ).some((row) => row.roleId === roleId);
}

export async function applyApproval(
  ctx: TenantFunctionContext,
  approval: Doc<"roleChangeApprovals">,
): Promise<
  RoleWriteOutcome | readonly { field: string; from?: string; to?: string }[]
> {
  const role = await ctx.tenantDb.get<Doc<"roles">>("roles", approval.roleId);
  if (role === null || role.status !== "ACTIVE")
    return refuse("ROLE_ARCHIVED", "approvalId");
  if (approval.kind === "ROLE_EDIT") {
    if (await actorHolds(ctx, role._id))
      return refuse("SELF_ESCALATION", "approvalId");
    const before = await roleCodes(ctx.tenantDb, role._id);
    const after = [...new Set([...before, ...approval.addedCodes])].sort();
    const selection = checkSelection(after);
    if (selection !== null) return refuse("APPROVAL_STALE", "approvalId");
    await writeRoleCodes(ctx, role._id, before, after);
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
  if (membership._id === ctx.tenant.membership._id)
    return refuse("SELF_ESCALATION", "approvalId");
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

/** An expired change grants nothing and leaves one audit row. */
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
