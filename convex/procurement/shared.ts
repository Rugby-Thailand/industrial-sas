import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import { appendDomainAudit } from "../lib/masterDataStore";
import { grantedPermissionsForMembership } from "../lib/navigationGrants";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import {
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
} from "../model/authorization/navigationPermissions";
import { CODE } from "../model/authorization/featureRegistry";
import { delegationActive } from "../model/procurement/approval";
import { routingKey } from "../model/procurement/requests";
import { fail, type Result } from "../model/result";
import { destinationAccess, recordReachable } from "./destinations";
import { decisionOutcome, requestStatus } from "./schema";

/*
 * Shared Purchasing endpoint plumbing. Every public function names exactly
 * one `procurement.*` permission and the module entitlement, so a disabled
 * organization sees neither the module nor its data.
 */

export const gate = (permissionCode: string) =>
  ({ permissionCode, entitlementKey: PROCUREMENT_ENTITLEMENT }) as const;
export const REQUESTER = gate(PROCUREMENT_PERMISSION.requestOwn);
/* Own requests' grid cells (Q5); reading them stays on `requestOwn`. */
export const REQUEST_CREATOR = gate(CODE.purchaseRequestsOwn.create);
export const DRAFT_EDITOR = gate(CODE.purchaseRequestsOwn.update);
export const APPROVER = gate(PROCUREMENT_PERMISSION.approvalDecide);
export const POLICY_ADMIN = gate(PROCUREMENT_PERMISSION.policyManage);
export const BUYER = gate(PROCUREMENT_PERMISSION.sourcingManage);
export const RELEASER = gate(PROCUREMENT_PERMISSION.orderRelease);
export const RECEIVER = gate(PROCUREMENT_PERMISSION.receiptRecord);
export const FINANCE = gate(PROCUREMENT_PERMISSION.financeRead);
export const RELEASE_ADMIN = gate(PROCUREMENT_PERMISSION.releaseManage);
export const MAX_ACTIVE_RULES = 100;
export const MAX_RULE_APPROVERS = 10;
export const MAX_DELEGATIONS_PER_DELEGATE = 20;

export type Refusal = { readonly code: string; readonly field?: string };
export const refuse = (code: string, field?: string) =>
  fail<Refusal>({ code, ...(field === undefined ? {} : { field }) });

export const commandOutcome = v.union(
  v.object({ ok: v.literal(true), id: v.string(), replayed: v.boolean() }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    field: v.optional(v.string()),
  }),
);

type Assignment = Doc<"procurementApprovalAssignments">;

/**
 * Every approver of the request's current revision. A rule names at most
 * `MAX_RULE_APPROVERS`; a larger set fails rather than closing only some.
 */
export async function currentAssignments(
  ctx: TenantFunctionContext,
  row: Doc<"procurementRequests">,
): Promise<readonly Assignment[]> {
  return await ctx.tenantDb
    .byIndex<Assignment>(
      "procurementApprovalAssignments",
      "by_orgId_requestId_revision",
      [
        { field: "requestId", value: row._id },
        { field: "revision", value: row.revision },
      ],
    )
    .all(
      MAX_RULE_APPROVERS +
        (row.reassignments?.filter((entry) => entry.revision === row.revision)
          .length ?? 0),
    );
}

/**
 * Whether the current revision is routed to the actor, directly or for an
 * approver who delegates to them now: what an approver may read. A prior
 * assignment does not expose a new revision or unsubmitted edits.
 */
export function routedToActor(
  ctx: TenantFunctionContext,
  assignments: readonly Assignment[],
  delegators: readonly string[],
) {
  const principals = new Set([ctx.tenant.actor._id, ...delegators]);
  return assignments.some((assignment) =>
    principals.has(assignment.approverUserId),
  );
}

/**
 * Whether a replayed result is still the actor's to see: its destination is
 * in their current warehouse scope, and a requester's request is their own.
 * An approver sees a replayed decision only while the request is still
 * routed to them, as `approvals:getAssigned` reads it, whatever their scope.
 */
async function replayVisible(
  ctx: TenantFunctionContext,
  table: TenantTableName,
  id: string,
) {
  if (table !== "procurementRequests") return recordReachable(ctx, table, id);
  const row = await loadRequest(ctx.tenantDb, id);
  if (ctx.permission.code === APPROVER.permissionCode) {
    if (row === null || row.status === "DRAFT") return false;
    const [assignments, delegators] = await Promise.all([
      currentAssignments(ctx, row),
      activeDelegators(ctx, Date.now()),
    ]);
    return routedToActor(ctx, assignments, delegators);
  }
  if (ctx.permission.code === POLICY_ADMIN.permissionCode) {
    return (
      row !== null && (await destinationAccess(ctx)(row.destinationWarehouseId))
    );
  }
  const actor = ctx.tenant.actor._id;
  return (
    row !== null &&
    (row.requesterUserId === actor || row.preparerUserId === actor) &&
    (await destinationAccess(ctx)(row.destinationWarehouseId))
  );
}

/**
 * One idempotent command. A retried request ID returns the original
 * answer; a reused ID with other arguments is refused. A replay, live or
 * from durable business state, is acknowledged only while the actor still
 * reaches its result; otherwise it answers `unreachable`, as a fresh
 * attempt would. `run` validates every refusal before its first write, so a
 * refusal commits nothing.
 */
export async function runCommand(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly requestId: string;
    readonly table: TenantTableName;
    readonly fingerprint: unknown;
    readonly findDurableReplay?: () => Promise<{
      readonly id: string;
      readonly actorUserId: string;
      readonly hash: string;
    } | null>;
    /** The refusal for a replay whose result is out of reach. */
    readonly unreachable?: Refusal;
  },
  run: (
    audit: AuditWriter,
    fingerprint: string,
  ) => Promise<Result<string, Refusal>>,
) {
  const { tenantDb } = ctx;
  const fingerprint = await fingerprintArguments(input.fingerprint);
  if (!fingerprint.ok)
    return { ok: false as const, code: fingerprint.error.code };
  const decision = await checkIdempotency({
    tenantDb,
    operation: input.operation,
    requestId: input.requestId,
    requestHash: fingerprint.value,
  });
  if (!decision.ok) return { ok: false as const, code: decision.error.code };
  const replay = async (id: string) => {
    if (await replayVisible(ctx, input.table, id))
      return { ok: true as const, id, replayed: true };
    const { code, field } = input.unreachable ?? { code: "NOT_FOUND" };
    return {
      ok: false as const,
      code,
      ...(field === undefined ? {} : { field }),
    };
  };
  if (decision.value.kind === "REPLAY") {
    if (decision.value.record.actorUserId !== ctx.tenant.actor._id)
      return { ok: false as const, code: "REQUEST_ARGUMENT_CONFLICT" };
    const id = await verifiedResultIdentity(decision.value.record, input.table);
    return id === null
      ? { ok: false as const, code: "REPLAY_RESULT_UNVERIFIABLE" }
      : await replay(id);
  }
  const durable = await input.findDurableReplay?.();
  if (durable) {
    return durable.actorUserId === ctx.tenant.actor._id &&
      durable.hash === fingerprint.value
      ? await replay(durable.id)
      : { ok: false as const, code: "REQUEST_ARGUMENT_CONFLICT" };
  }
  const context = writeContextOf(ctx, {
    table: input.table,
    operation: input.operation,
    requestId: input.requestId,
  });
  const result = await run(
    (entityId, fields, table = input.table) =>
      appendDomainAudit(context, {
        entityTable: table,
        entityId,
        changes: fields.map((field) => ({ field })),
      }),
    fingerprint.value,
  );
  if (!result.ok)
    return {
      ok: false as const,
      code: result.error.code,
      ...(result.error.field === undefined
        ? {}
        : { field: result.error.field }),
    };
  await writeIdempotencyRecord({
    tenantDb,
    operation: input.operation,
    requestId: input.requestId,
    requestHash: fingerprint.value,
    resultRef: result.value,
    resultHash: await resultIdentityDigest(input.table, result.value),
    actorUserId: ctx.tenant.actor._id,
    now: context.now,
  });
  return { ok: true as const, id: result.value, replayed: false };
}

/** Records which fields a command changed (names only, never values). */
export type AuditWriter = (
  entityId: string,
  fields: readonly string[],
  table?: TenantTableName,
) => Promise<void>;

export async function loadSettings(tenantDb: TenantDocumentAccess) {
  return await tenantDb
    .byIndex<Doc<"procurementSettings">>("procurementSettings", "by_orgId")
    .unique();
}

/**
 * Issue the next request or order number. Only the kind's
 * `procurementSequences` row is written, never `procurementSettings`. An
 * organization numbered before that table existed continues from the
 * legacy counter on its settings.
 */
export async function nextProcurementSequence(
  tenantDb: TenantDocumentAccess,
  settings: Doc<"procurementSettings">,
  kind: Doc<"procurementSequences">["kind"],
  now: number,
) {
  const row = await tenantDb
    .byIndex<Doc<"procurementSequences">>(
      "procurementSequences",
      "by_orgId_kind",
      [{ field: "kind", value: kind }],
    )
    .unique();
  if (row !== null) {
    const sequence = row.lastSequence + 1;
    await tenantDb.patch("procurementSequences", row._id, {
      lastSequence: sequence,
      updatedAt: now,
    });
    return sequence;
  }
  const sequence =
    (kind === "REQUEST"
      ? settings.requestSequence
      : (settings.orderSequence ?? 0)) + 1;
  await tenantDb.insert("procurementSequences", {
    kind,
    lastSequence: sequence,
    updatedAt: now,
  });
  return sequence;
}

/** A bounded directory. A name prefix makes suppliers beyond the first page reachable. */
export async function supplierDirectory(
  tenantDb: TenantDocumentAccess,
  namePrefix?: string,
) {
  const prefix = routingKey(namePrefix ?? "");
  if (prefix.length > 200) return [];
  const rows = await tenantDb
    .byIndex<Doc<"procurementSuppliers">>(
      "procurementSuppliers",
      "by_orgId_normalizedName",
      [],
      prefix === ""
        ? undefined
        : {
            field: "normalizedName",
            lower: { value: prefix, inclusive: true },
          },
    )
    .take(100);
  return rows.filter((row) => row.normalizedName.startsWith(prefix));
}

export async function loadRequest(
  tenantDb: TenantDocumentAccess,
  id: string,
): Promise<Doc<"procurementRequests"> | null> {
  return await tenantDb.get<Doc<"procurementRequests">>(
    "procurementRequests",
    id,
  );
}

/**
 * Open the approved request's lines to buyers, once, in the approving
 * mutation. Each line's whole approved quantity starts open.
 */
export async function openDemand(
  tenantDb: TenantDocumentAccess,
  row: Doc<"procurementRequests">,
  now: number,
) {
  for (const line of row.lines)
    await tenantDb.insert("procurementDemandLines", {
      requestId: row._id,
      requestNumber: row.number,
      requestRevision: row.revision,
      lineKey: line.lineKey,
      description: line.description,
      unit: line.unit,
      quantityScale: line.quantityScale,
      unitPriceMinor: line.unitPriceMinor,
      currency: row.currency,
      department: row.department,
      destinationWarehouseId: row.destinationWarehouseId,
      destination: row.destination,
      approvedUnits: line.quantityUnits,
      heldUnits: 0,
      orderedUnits: 0,
      canceledUnits: 0,
      openUnits: line.quantityUnits,
      state: "OPEN" as const,
      approvedAt: now,
      updatedAt: now,
    });
}

/** Requester, preparer and material editors: none may approve the request. */
export const conflictedUsers = (
  row: Doc<"procurementRequests">,
): ReadonlySet<string> =>
  new Set([row.requesterUserId, row.preparerUserId, ...row.editorUserIds]);

/** Eligible principals must be active members with the same grant as an approver. */
export async function isEligibleApprover(
  ctx: Pick<TenantFunctionContext, "tenantDb" | "members">,
  userId: string,
) {
  const member = await ctx.members.get(userId);
  if (!member?.active) return false;
  const grants = await grantedPermissionsForMembership(
    ctx.tenantDb,
    member.membershipId,
    [PROCUREMENT_PERMISSION.approvalDecide],
  );
  return grants.length > 0;
}

/** The delegate's unrevoked and unexpired grants, including scheduled grants. */
export async function availableDelegations(
  tenantDb: TenantDocumentAccess,
  delegateUserId: string,
  now: number,
) {
  const equality = [
    { field: "delegateUserId", value: delegateUserId },
    { field: "revokedAt", value: undefined, missing: true as const },
  ];
  const index = "by_orgId_delegateUserId_revokedAt_endsAt";
  const [openEnded, fixedTerm] = await Promise.all([
    tenantDb
      .byIndex<Doc<"procurementDelegations">>("procurementDelegations", index, [
        ...equality,
        { field: "endsAt", value: undefined, missing: true },
      ])
      .all(1000),
    tenantDb
      .byIndex<Doc<"procurementDelegations">>(
        "procurementDelegations",
        index,
        equality,
        { field: "endsAt", lower: { value: now, inclusive: false } },
      )
      .all(1000),
  ]);
  return [...openEnded, ...fixedTerm];
}

/** Users who currently and validly delegate their approvals to the actor. */
export async function activeDelegators(
  ctx: TenantFunctionContext,
  now: number,
) {
  const rows = await availableDelegations(
    ctx.tenantDb,
    ctx.tenant.actor._id,
    now,
  );
  const principals = [
    ...new Set(
      rows
        .filter((row) => delegationActive(row, now))
        .map((row) => row.delegatorUserId),
    ),
  ];
  const eligible = await Promise.all(
    principals.map((id) => isEligibleApprover(ctx, id)),
  );
  return principals.filter((_, index) => eligible[index]);
}

/* Public projections -------------------------------------------------- */

const person = v.object({ userId: v.string(), name: v.string() });

export const requestSummary = v.object({
  purchaseRequestId: v.string(),
  number: v.string(),
  title: v.string(),
  status: requestStatus,
  department: v.string(),
  currency: v.string(),
  totalMinor: v.number(),
  requesterName: v.string(),
  updatedAt: v.number(),
});

export const requestDetail = v.object({
  purchaseRequestId: v.string(),
  number: v.string(),
  title: v.string(),
  status: requestStatus,
  revision: v.number(),
  version: v.number(),
  department: v.string(),
  category: v.string(),
  currency: v.string(),
  destinationWarehouseId: v.string(),
  destination: v.string(),
  neededBy: v.optional(v.string()),
  notes: v.optional(v.string()),
  lines: v.array(
    v.object({
      lineKey: v.string(),
      description: v.string(),
      quantityUnits: v.number(),
      quantityScale: v.number(),
      unit: v.string(),
      unitPriceMinor: v.number(),
      amountMinor: v.number(),
    }),
  ),
  totalMinor: v.number(),
  requester: person,
  route: v.optional(
    v.object({
      matchedBy: v.union(v.literal("RULE"), v.literal("POLICY_OWNER")),
      ruleName: v.optional(v.string()),
      fallbackReason: v.optional(v.string()),
      policyVersion: v.number(),
      approvers: v.array(person),
      originalApprovers: v.optional(v.array(person)),
    }),
  ),
  reassignments: v.optional(
    v.array(
      v.object({
        revision: v.number(),
        fromApprovers: v.array(person),
        toApprover: person,
        reason: v.string(),
        reassignedByName: v.string(),
        reassignedAt: v.number(),
      }),
    ),
  ),
  decisions: v.array(
    v.object({
      revision: v.number(),
      outcome: decisionOutcome,
      reason: v.optional(v.string()),
      actorName: v.string(),
      channel: v.optional(v.literal("LINE")),
      onBehalfOfName: v.optional(v.string()),
      decidedAt: v.number(),
    }),
  ),
  submittedAt: v.optional(v.number()),
  updatedAt: v.number(),
});

/** Display names, read once per user through this organization's members. */
export function nameReader(ctx: TenantFunctionContext) {
  const cache = new Map<string, Promise<string>>();
  return (userId: string) => {
    let name = cache.get(userId);
    if (name === undefined) {
      name = ctx.members.displayName(userId).then((value) => value ?? "—");
      cache.set(userId, name);
    }
    return name;
  };
}

export async function summarize(
  names: ReturnType<typeof nameReader>,
  row: Doc<"procurementRequests">,
) {
  return {
    purchaseRequestId: row._id,
    number: row.number,
    title: row.title,
    status: row.status,
    department: row.department,
    currency: row.currency,
    totalMinor: row.totalMinor,
    requesterName: await names(row.requesterUserId),
    updatedAt: row.updatedAt,
  };
}

export async function describeRequest(
  ctx: TenantFunctionContext,
  row: Doc<"procurementRequests">,
  content:
    Doc<"procurementRequests"> | Doc<"procurementRequestRevisions"> = row,
) {
  const names = nameReader(ctx);
  const decisions = await ctx.tenantDb
    .byIndex<Doc<"procurementRequestDecisions">>(
      "procurementRequestDecisions",
      "by_orgId_requestId_decidedAt",
      [{ field: "requestId", value: row._id }],
    )
    .take(100, "desc");
  return {
    purchaseRequestId: row._id,
    number: row.number,
    title: content.title,
    status: row.status,
    revision: row.revision,
    version: row.version,
    department: content.department,
    category: content.category,
    currency: content.currency,
    destinationWarehouseId: content.destinationWarehouseId,
    destination: content.destination,
    ...(content.neededBy === undefined ? {} : { neededBy: content.neededBy }),
    ...(content.notes === undefined ? {} : { notes: content.notes }),
    lines: content.lines,
    totalMinor: content.totalMinor,
    requester: {
      userId: row.requesterUserId,
      name: await names(row.requesterUserId),
    },
    ...(row.route === undefined
      ? {}
      : {
          route: {
            matchedBy: row.route.matchedBy,
            ...(row.route.ruleName === undefined
              ? {}
              : { ruleName: row.route.ruleName }),
            ...(row.route.fallbackReason === undefined
              ? {}
              : { fallbackReason: row.route.fallbackReason }),
            policyVersion: row.route.policyVersion,
            approvers: await Promise.all(
              row.route.approverUserIds.map(async (userId) => ({
                userId,
                name: await names(userId),
              })),
            ),
            ...(row.route.originalApproverUserIds === undefined
              ? {}
              : {
                  originalApprovers: await Promise.all(
                    row.route.originalApproverUserIds.map(async (userId) => ({
                      userId,
                      name: await names(userId),
                    })),
                  ),
                }),
          },
        }),
    ...(row.reassignments === undefined || row.reassignments.length === 0
      ? {}
      : {
          reassignments: await Promise.all(
            row.reassignments.map(async (entry) => ({
              revision: entry.revision,
              fromApprovers: await Promise.all(
                entry.fromApproverUserIds.map(async (userId) => ({
                  userId,
                  name: await names(userId),
                })),
              ),
              toApprover: {
                userId: entry.toApproverUserId,
                name: await names(entry.toApproverUserId),
              },
              reason: entry.reason,
              reassignedByName: await names(entry.reassignedByUserId),
              reassignedAt: entry.reassignedAt,
            })),
          ),
        }),
    decisions: await Promise.all(
      [...decisions].reverse().map(async (decision) => ({
        revision: decision.revision,
        outcome: decision.outcome,
        ...(decision.reason === undefined ? {} : { reason: decision.reason }),
        actorName: await names(decision.actorUserId),
        ...(decision.channel ? { channel: decision.channel } : {}),
        ...(decision.onBehalfOfUserId === undefined
          ? {}
          : { onBehalfOfName: await names(decision.onBehalfOfUserId) }),
        decidedAt: decision.decidedAt,
      })),
    ),
    ...(row.submittedAt === undefined ? {} : { submittedAt: row.submittedAt }),
    updatedAt: row.updatedAt,
  };
}
