import { v, type Infer } from "convex/values";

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
import { STAFF_LINE_PERMISSION_CODES } from "../lib/permissions";
import { STAFF_LINE_ENTITLEMENT } from "../model/authorization/navigationPermissions";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { ApprovalBypassReason } from "../lib/validators";
import {
  isTenantCode,
  validateRoleCellSelection,
  type RoleCellSelectionProblem,
} from "../model/authorization/featureRegistry";
import { isBuiltinRoleName } from "../model/authorization/builtinRoleNames";
import {
  withBridgedCodes,
  type SplitMarkers,
} from "../model/authorization/roleSplits";

const MAX_ROLE_NAME_LENGTH = 80;
const MAX_ROLE_DESCRIPTION_LENGTH = 500;
/** Roles and members an Access page read covers. */
const MAX_ROLES = 500;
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

export type RoleWriteOutcome = Infer<typeof roleWriteOutcome>;
type RoleWriteSuccess = Extract<RoleWriteOutcome, { ok: true }>;
type RoleWriteFailure = Extract<RoleWriteOutcome, { ok: false }>;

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

function selectionRefusal(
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

export const auditChange = v.object({
  field: v.string(),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
});
export type AuditChange = Infer<typeof auditChange>;

export const codesText = (codes: Iterable<string>) =>
  [...codes].sort().join(",");

/**
 * What the page showed when the change was made. A save replaces the whole
 * list, so one made from an older list would put back what another
 * administrator just took away. A tab from before this argument sends none
 * and is refused as well: nothing tells its additions from such leftovers.
 */
export const fromArg = v.optional(v.array(v.string()));

/** The refusal when the list is no longer the one the change started from. */
export const changedSince = (
  from: readonly string[] | undefined,
  now: Iterable<string>,
  field: string,
): RoleWriteFailure | null =>
  from !== undefined && codesText(new Set(from)) === codesText(now)
    ? null
    : refuse("ACCESS_CHANGED", field);

/** One domain row per role, assignment or approval change (E4.2). */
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
export function listOrgRoles(tenantDb: TenantDocumentAccess) {
  return tenantDb
    .byIndex<Doc<"roles">>("roles", "by_orgId_key", [])
    .all(MAX_ROLES);
}

export function rolePermissionRows(
  tenantDb: TenantDocumentAccess,
  roleId: Id<"roles">,
) {
  return tenantDb
    .byIndex<Doc<"rolePermissions">>(
      "rolePermissions",
      "by_orgId_roleId_permissionCode",
      [{ field: "roleId", value: roleId }],
    )
    .take(ROLE_PERMISSION_LIMIT + 1);
}

/**
 * The role's registry codes as it grants them. A stored code the registry
 * no longer lists (a removed feature) is never shown or granted, and the
 * next save drops it. A role saved before a split also shows the codes it
 * still grants through the split's source, so the grid, copies and the next
 * save keep that access. The bridge comes first: the source can itself be a
 * code the registry no longer lists.
 */
export async function roleCodes(
  tenantDb: TenantDocumentAccess,
  role: Pick<Doc<"roles">, "_id" | keyof SplitMarkers>,
): Promise<string[]> {
  const rows = await rolePermissionRows(tenantDb, role._id);
  return withBridgedCodes(
    rows.map((row) => row.permissionCode),
    role,
  )
    .filter(isTenantCode)
    .sort();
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

/** Requests still inside their window; one past `expiresAt` counts as expired. */
export function pendingApprovals(tenantDb: TenantDocumentAccess, now: number) {
  return tenantDb
    .byIndex<Doc<"roleChangeApprovals">>(
      "roleChangeApprovals",
      "by_orgId_status_expiresAt",
      [{ field: "status", value: "PENDING" }],
      { field: "expiresAt", lower: { value: now, inclusive: false } },
    )
    .all(MAX_ROLES);
}

export function administrators(ctx: TenantFunctionContext, now: number) {
  return accessAdministrators(
    tenantAccessAdministratorReader(ctx.tenantDb),
    now,
  );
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

/**
 * Active role names are unique in an organization, ignoring case (E2.1), and
 * no custom role may be called what a built-in role is called on screen. A
 * role may keep the name it has, also when a built-in one came after it.
 */
export async function nameTaken(
  tenantDb: TenantDocumentAccess,
  name: string,
  except?: Doc<"roles">,
): Promise<boolean> {
  if (name === except?.name) return false;
  if (isBuiltinRoleName(name)) return true;
  const wanted = name.toLocaleLowerCase();
  return (await listOrgRoles(tenantDb)).some(
    (role) =>
      role._id !== except?._id &&
      role.status === "ACTIVE" &&
      role.name.trim().toLocaleLowerCase() === wanted,
  );
}

export async function entitlementEnabled(
  tenantDb: TenantDocumentAccess,
  key: string,
) {
  const row = await tenantDb
    .byIndex<Doc<"entitlements">>("entitlements", "by_orgId_key", [
      { field: "key", value: key },
    ])
    .unique();
  return row?.enabled === true;
}

export const isStaffLineCode = (code: string) =>
  STAFF_LINE_PERMISSION_CODES.includes(code);

export async function visibleCodes(
  tenantDb: TenantDocumentAccess,
  codes: string[],
) {
  if (
    !codes.some(isStaffLineCode) ||
    (await entitlementEnabled(tenantDb, STAFF_LINE_ENTITLEMENT))
  )
    return codes;
  return codes.filter((code) => !isStaffLineCode(code));
}
