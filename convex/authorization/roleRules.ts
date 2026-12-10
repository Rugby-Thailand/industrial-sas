import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  accessAdministrators,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import {
  MEMBERSHIP_ROLE_LIMIT,
  ROLE_PERMISSION_LIMIT,
} from "../lib/authorization";
import {
  fingerprintArguments,
  checkIdempotency,
  sha256Hex,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { ApprovalBypassReason } from "../lib/validators";
import {
  ROLLOUT_SWITCHES,
  validateRoleCellSelection,
  type RoleCellSelectionProblem,
} from "../model/authorization/featureRegistry";

export const MAX_ROLE_NAME_LENGTH = 80;
export const MAX_ROLE_DESCRIPTION_LENGTH = 500;
/** Roles and members an Access page read covers; beyond it, `complete` is false. */
export const MAX_ROLES = 500;
export const MAX_MEMBERS = 500;

export const roleWriteOutcome = v.union(
  v.object({
    ok: v.literal(true),
    replayed: v.boolean(),
    status: v.union(v.literal("APPLIED"), v.literal("PENDING_APPROVAL")),
    roleId: v.optional(v.string()),
    approvalIds: v.array(v.string()),
  }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    field: v.optional(v.string()),
    problems: v.optional(
      v.array(
        v.object({
          code: v.string(),
          problem: v.string(),
          readCode: v.optional(v.string()),
        }),
      ),
    ),
  }),
);

export interface RoleWriteSuccess {
  readonly ok: true;
  readonly replayed: boolean;
  readonly status: "APPLIED" | "PENDING_APPROVAL";
  readonly roleId?: string;
  readonly approvalIds: string[];
}
export interface RoleWriteFailure {
  readonly ok: false;
  readonly code: string;
  readonly field?: string;
  readonly problems?: {
    code: string;
    problem: string;
    readCode?: string;
  }[];
}
export type RoleWriteOutcome = RoleWriteSuccess | RoleWriteFailure;

export const refuse = (code: string, field?: string): RoleWriteFailure => ({
  ok: false,
  code,
  ...(field === undefined ? {} : { field }),
});

export const applied = (
  approvalIds: readonly string[],
  roleId?: string,
): RoleWriteSuccess => ({
  ok: true,
  replayed: false,
  status: approvalIds.length === 0 ? "APPLIED" : "PENDING_APPROVAL",
  ...(roleId === undefined ? {} : { roleId }),
  approvalIds: [...approvalIds],
});

export function selectionRefusal(
  problems: readonly RoleCellSelectionProblem[],
): RoleWriteFailure {
  return {
    ok: false,
    code: "INVALID_PERMISSION_SELECTION",
    field: "permissionCodes",
    problems: problems.map((problem) => ({ ...problem })),
  };
}

export function checkSelection(
  codes: readonly string[],
): RoleWriteFailure | null {
  const problems = validateRoleCellSelection(codes);
  return problems.length === 0 ? null : selectionRefusal(problems);
}

/**
 * Runs a role command once per request ID: a replay with the same arguments
 * returns the stored answer, a changed payload is refused, and a refusal
 * stores nothing so the caller may retry.
 */
export async function onceForRequest(
  ctx: TenantFunctionContext,
  operation: string,
  args: { readonly requestId: string },
  run: () => Promise<RoleWriteOutcome>,
): Promise<RoleWriteOutcome> {
  if (args.requestId.trim().length === 0 || args.requestId.length > 200)
    return refuse("REQUEST_ID_INVALID", "requestId");
  const fingerprint = await fingerprintArguments({
    actor: ctx.tenant.actor._id,
    args,
  });
  if (!fingerprint.ok) return refuse("REQUEST_ID_INVALID", "requestId");
  const decision = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation,
    requestId: args.requestId,
    requestHash: fingerprint.value,
  });
  if (!decision.ok) return refuse(decision.error.code);
  if (decision.value.kind === "REPLAY") {
    const { resultRef, resultHash } = decision.value.record;
    if (!resultRef || resultHash !== (await sha256Hex(resultRef)))
      return refuse("REQUEST_REPLAY_UNVERIFIABLE");
    return { ...(JSON.parse(resultRef) as RoleWriteSuccess), replayed: true };
  }
  const outcome = await run();
  if (!outcome.ok) return outcome;
  const resultRef = JSON.stringify(outcome);
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation,
    requestId: args.requestId,
    requestHash: fingerprint.value,
    resultRef,
    resultHash: await sha256Hex(resultRef),
    actorUserId: ctx.tenant.actor._id,
    now: Date.now(),
  });
  return outcome;
}

export type AuditChange = { field: string; from?: string; to?: string };

export const codesText = (codes: Iterable<string>) =>
  [...codes].sort().join(",");

/** One domain row per role, assignment, approval or switch change (E4.2). */
export async function auditAccessChange(
  ctx: TenantFunctionContext,
  input: {
    readonly action: string;
    readonly entityTable: "roles" | "memberships" | "roleChangeApprovals";
    readonly entityId: string;
    readonly changes: readonly AuditChange[];
    readonly approvalBypassReason?: ApprovalBypassReason;
  },
): Promise<void> {
  await ctx.tenantDb.insert("auditEvents", {
    occurredAt: Date.now(),
    actorKind: "USER" as const,
    actorUserId: ctx.tenant.actor._id,
    action: input.action,
    permissionCode: ctx.permission.code,
    entityTable: input.entityTable,
    entityId: input.entityId,
    outcome: "ALLOWED" as const,
    requestId: ctx.requestId,
    changes: input.changes.map((change) => ({ ...change })),
    ...(input.approvalBypassReason === undefined
      ? {}
      : {
          approvalBypassReason: input.approvalBypassReason,
          severity: "HIGH" as const,
        }),
  });
}

/**
 * One bounded batch read: Convex allows a single `.paginate()` per function,
 * so these admin reads never page. Overflow fails closed (CAPACITY_DATA_LIMIT).
 */
async function bounded<Row>(read: Promise<readonly Row[]>) {
  return { rows: [...(await read)], complete: true as const };
}

export function listOrgRoles(tenantDb: TenantDocumentAccess) {
  return bounded(
    tenantDb.byIndex<Doc<"roles">>("roles", "by_orgId_key", []).all(MAX_ROLES),
  );
}

export async function roleCodes(
  tenantDb: TenantDocumentAccess,
  roleId: Id<"roles">,
): Promise<string[]> {
  const rows = await tenantDb
    .byIndex<Doc<"rolePermissions">>(
      "rolePermissions",
      "by_orgId_roleId_permissionCode",
      [{ field: "roleId", value: roleId }],
    )
    .take(ROLE_PERMISSION_LIMIT + 1);
  return rows.map((row) => row.permissionCode).sort();
}

export async function roleHolders(
  tenantDb: TenantDocumentAccess,
  roleId: Id<"roles">,
) {
  return [
    ...(await tenantDb
      .byIndex<Doc<"membershipRoles">>("membershipRoles", "by_orgId_roleId", [
        { field: "roleId", value: roleId },
      ])
      .all(MAX_MEMBERS * 4)),
  ];
}

export function membershipRoleRows(
  tenantDb: TenantDocumentAccess,
  membershipId: Id<"memberships">,
) {
  return tenantDb
    .byIndex<Doc<"membershipRoles">>(
      "membershipRoles",
      "by_orgId_membershipId_roleId",
      [{ field: "membershipId", value: membershipId }],
    )
    .take(MEMBERSHIP_ROLE_LIMIT + 1);
}

export function pendingApprovals(tenantDb: TenantDocumentAccess, now: number) {
  return bounded(
    tenantDb
      .byIndex<Doc<"roleChangeApprovals">>(
        "roleChangeApprovals",
        "by_orgId_status_expiresAt",
        [{ field: "status", value: "PENDING" }],
        { field: "expiresAt", lower: { value: now, inclusive: false } },
      )
      .all(MAX_ROLES),
  );
}

export function administrators(ctx: TenantFunctionContext, now: number) {
  return accessAdministrators(
    tenantAccessAdministratorReader(ctx.tenantDb),
    now,
  );
}

/** Rollout switch keys that are off here; a missing row is off (E5.3). */
export async function switchedOffKeys(
  tenantDb: TenantDocumentAccess,
): Promise<string[]> {
  const off: string[] = [];
  for (const { key } of ROLLOUT_SWITCHES) {
    const row = await tenantDb
      .byIndex<Doc<"featureSwitches">>(
        "featureSwitches",
        "by_orgId_switchKey",
        [{ field: "switchKey", value: key }],
      )
      .first();
    // A missing row is on; only an explicit or malformed row turns it off.
    if (row !== null && row.enabled !== true) off.push(key);
  }
  return off.sort();
}

export function normalizeRoleText(input: {
  readonly name?: string;
  readonly description?: string;
}): { ok: true; name?: string; description?: string } | RoleWriteFailure {
  const name = input.name?.trim();
  if (
    name !== undefined &&
    (name.length === 0 || name.length > MAX_ROLE_NAME_LENGTH)
  )
    return refuse("ROLE_NAME_INVALID", "name");
  const description = input.description?.trim();
  if (
    description !== undefined &&
    description.length > MAX_ROLE_DESCRIPTION_LENGTH
  )
    return refuse("ROLE_DESCRIPTION_INVALID", "description");
  return {
    ok: true,
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
  };
}

/** Active role names are unique in an organization, ignoring case (E2.1). */
export async function nameTaken(
  tenantDb: TenantDocumentAccess,
  name: string,
  exceptRoleId?: Id<"roles">,
): Promise<boolean> {
  const wanted = name.toLocaleLowerCase();
  const { rows } = await listOrgRoles(tenantDb);
  return rows.some(
    (role) =>
      role._id !== exceptRoleId &&
      role.status === "ACTIVE" &&
      role.name.trim().toLocaleLowerCase() === wanted,
  );
}
