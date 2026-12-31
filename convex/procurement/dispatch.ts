import { makeFunctionReference, type Scheduler } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import {
  decideAuthorization,
  NO_AUTHORIZATION_POLICY_FACTS,
  resolveAuthorizationFacts,
} from "../lib/authorization";
import { createConvexAuthorizationLookups } from "../lib/authorizationLookupsConvex";
import { PERMISSIONS_BY_CODE } from "../lib/permissions";
import { resolveTenantContext } from "../lib/tenantContext";
import { createConvexTenantContextLookups } from "../lib/tenantContextLookups";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMemberDirectory } from "../lib/memberDirectory";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { effectiveMode } from "../model/procurement/autoRelease";
import {
  PROCUREMENT_ENTITLEMENT,
  PROCUREMENT_PERMISSION,
} from "../model/authorization/navigationPermissions";
import {
  DISPATCH_LIMITS,
  acknowledge as acknowledgeDelivery,
  checkResult,
  claim as claimDelivery,
  dispatchKey,
  expire,
  isRefused,
  nextAction,
  refuseClaim,
  retry as retryDelivery,
  settle as settleDelivery,
  startCheck,
  type DeliveryPatch,
} from "../model/procurement/dispatch";
import { ok, type Result } from "../model/result";
import {
  canRecoverDispatch,
  loadDispatch,
  snapshotDigest,
  supplierDocument,
  supplierDocumentValidator,
  verifiedRecipient,
  writeDispatch,
  type Dispatch,
  type Store,
} from "./dispatchRecords";
import { scopedQueue } from "./destinations";
import {
  currentOrder,
  finalizeIssue,
  loadOrder,
  loadRevision,
  planIssue,
  sendBlocker,
  text,
} from "./orders";
import {
  RELEASER,
  commandOutcome,
  nameReader,
  refuse,
  runCommand,
  type Refusal,
} from "./shared";
import {
  ORGANIZATION_SCOPE,
  currentRule,
  dispatchPause,
  procurementEnabled,
} from "./releasePolicy";
import { deliveryAction, deliveryState } from "./schema";

/*
 * Supplier dispatch from 360 (`procurement.order.release`). Release records
 * a queued send intent for the exact authorized revision and schedules the
 * worker from the committed mutation; it never issues. The worker claims
 * one send under a lease, rechecking the releaser's grant, the order and
 * the verified recipient as that explicit actor, and settles by lease and
 * version. Only provider acceptance or manual-send evidence issues the
 * revision. Unknown outcomes wait for the owner to reconcile; nothing here
 * retries a send on its own. An automatic release rule queues through the
 * same path with the system as its actor and the rule versions as its
 * authority. A dispatch pause stops new claims and new queuing; sends
 * already in flight still settle and reconcile.
 */

const LIST_LIMIT = 50;
const PROVIDER_CODE = /^[A-Z0-9_]{1,64}$/u;

const deliverReference = makeFunctionReference<
  "action",
  { dispatchId: string; queuedVersion: number },
  null
>("procurement/dispatchWorker:deliver");
const expireQueueReference = makeFunctionReference<
  "mutation",
  { dispatchId: string; queuedVersion: number },
  null
>("procurement/dispatch:expireQueue");
const checkReference = makeFunctionReference<
  "action",
  { dispatchId: string; checkId: string },
  null
>("procurement/dispatchWorker:checkStatus");
const expireReference = makeFunctionReference<
  "mutation",
  { dispatchId: string; leaseId: string },
  null
>("procurement/dispatch:expireLease");

const expireCheckReference = makeFunctionReference<
  "mutation",
  { dispatchId: string; checkId: string },
  null
>("procurement/dispatch:expireCheck");

const dispatchTarget = {
  table: "procurementDispatches",
  id: ({ dispatchId }: { dispatchId: string }) => dispatchId,
} as const;

function scheduler(ctx: TenantFunctionContext) {
  if (ctx.scheduler === undefined)
    throw new Error("Dispatch commands run in an authenticated mutation");
  return ctx.scheduler;
}

async function scheduleSend(
  jobs: Scheduler,
  dispatchId: string,
  queuedVersion: number,
) {
  const args = { dispatchId, queuedVersion };
  await jobs.runAfter(0, deliverReference, args);
  await jobs.runAfter(DISPATCH_LIMITS.leaseMs, expireQueueReference, args);
}

/** The current revision of a live order, and that it is still this send's. */
async function sendTarget(
  ctx: Store,
  row: Pick<Dispatch, "orderId" | "revision">,
) {
  const order = await loadOrder(ctx, row.orderId);
  if (
    order === null ||
    order.status === "CANCELED" ||
    order.dispatchStatus === "ISSUED" ||
    order.revision !== row.revision
  )
    return null;
  const revision = await loadRevision(ctx, order._id, row.revision);
  return revision === null || revision.discardedAt !== undefined
    ? null
    : { order, revision };
}

/** Everything a provider send rechecks: sign-off, envelope, recipient, quantities. */
export async function readiness(
  ctx: Store,
  target: NonNullable<Awaited<ReturnType<typeof sendTarget>>>,
): Promise<Result<string, Refusal>> {
  const { order, revision } = target;
  const blocked = await sendBlocker(ctx, order, revision);
  if (blocked !== null) return refuse(blocked.code);
  const recipient = verifiedRecipient(
    await ctx.tenantDb.get("procurementSuppliers", order.supplierId),
  );
  if (!recipient.ok) return recipient;
  // Acceptance must always be recordable, so its conversion is checked now.
  const plan = await planIssue(ctx, order._id);
  return plan.ok ? recipient : plan;
}

/** A dispatch pause refuses new sends to the order's supplier. */
async function pauseRefusal(ctx: Store, supplierId: string) {
  return (await dispatchPause(ctx, supplierId)) === null
    ? null
    : refuse("DISPATCH_PAUSED");
}

/**
 * Persist the queued send intent of an exact authorized revision and
 * schedule the worker from the committed mutation: the one queuing step of
 * buyer release and automatic release. The caller has checked readiness.
 */
export async function queueSend(
  ctx: Store,
  jobs: Scheduler,
  input: {
    readonly order: Doc<"procurementOrders">;
    readonly revision: Doc<"procurementOrderRevisions">;
    readonly recipient: string;
    readonly ownerUserId: Id<"users">;
    readonly releasedByUserId?: Id<"users">;
    readonly release?: { readonly requestId: string; readonly hash: string };
    readonly automatic?: Dispatch["automatic"];
    readonly now: number;
  },
) {
  const { order, revision, now } = input;
  const document = supplierDocument(order, revision);
  const dispatchId = (await ctx.tenantDb.insert("procurementDispatches", {
    orderId: order._id,
    orderNumber: order.number,
    destinationWarehouseId: order.destinationWarehouseId,
    revision: revision.revision,
    method: "PROVIDER" as const,
    channel: "EMAIL" as const,
    recipient: input.recipient,
    idempotencyKey: dispatchKey(order._id, revision.revision),
    snapshotDigest: await snapshotDigest(document),
    state: "QUEUED" as const,
    uncertain: false,
    version: 1,
    attempts: [],
    ownerUserId: input.ownerUserId,
    ...(input.releasedByUserId === undefined
      ? {}
      : { releasedByUserId: input.releasedByUserId }),
    attention: "NONE" as const,
    ...(input.release === undefined
      ? {}
      : {
          releaseRequestId: input.release.requestId,
          releaseRequestHash: input.release.hash,
        }),
    ...(input.automatic === undefined ? {} : { automatic: input.automatic }),
    createdAt: now,
    updatedAt: now,
  })) as Id<"procurementDispatches">;
  await scheduleSend(jobs, dispatchId, 1);
  return dispatchId;
}

/** The send the releaser may recover, at the version they saw. */
async function recoverableDispatch(
  ctx: TenantFunctionContext,
  dispatchId: string,
  expectedVersion: number,
): Promise<Result<Dispatch, Refusal>> {
  const row = await ctx.tenantDb.get<Dispatch>(
    "procurementDispatches",
    dispatchId,
  );
  if (row === null || !(await canRecoverDispatch(ctx)(row)))
    return refuse("NOT_FOUND");
  if (row.version !== expectedVersion) return refuse("STALE_REVISION");
  return ok(row);
}

function recoveryOwner(ctx: TenantFunctionContext, row: Dispatch) {
  return row.ownerUserId === ctx.tenant.actor._id
    ? {}
    : {
        ownerUserId: ctx.tenant.actor._id,
        releasedByUserId: row.releasedByUserId ?? row.ownerUserId,
      };
}

/* Queries --------------------------------------------------------------- */

/** The viewer's sends and orphaned sends they can recover. */
export const listExceptions = queryWithOrg({
  ...RELEASER,
  target: { table: "procurementDispatches" },
  args: {},
  returns: v.object({
    items: v.array(
      v.object({
        dispatchId: v.string(),
        orderId: v.string(),
        orderNumber: v.string(),
        revision: v.number(),
        state: deliveryState,
        nextAction: deliveryAction,
        failureCode: v.optional(v.string()),
        conflict: v.optional(v.literal("ACCEPTED_AFTER_CANCEL")),
        owner: v.object({ userId: v.string(), name: v.string() }),
        updatedAt: v.number(),
      }),
    ),
    isDone: v.boolean(),
  }),
  handler: async (ctx) => {
    const actor = ctx.tenant.actor._id;
    const recover = canRecoverDispatch(ctx);
    const table = "procurementDispatches";
    const open = { field: "attention", value: "OPEN" } as const;
    // Scope applies at the index and recovery eligibility before the bound,
    // so sends elsewhere never hide one the viewer may recover.
    const [owned, others] = await Promise.all([
      scopedQueue<Dispatch>(
        ctx,
        (destination) =>
          destination === undefined
            ? {
                table,
                index: "by_orgId_ownerUserId_attention_updatedAt",
                equality: [{ field: "ownerUserId", value: actor }, open],
                field: "updatedAt",
              }
            : {
                table,
                index:
                  "by_orgId_ownerUserId_destinationWarehouseId_attention_updatedAt",
                equality: [
                  { field: "ownerUserId", value: actor },
                  { field: "destinationWarehouseId", value: destination },
                  open,
                ],
                field: "updatedAt",
              },
        recover,
        LIST_LIMIT + 1,
      ),
      scopedQueue<Dispatch>(
        ctx,
        (destination) =>
          destination === undefined
            ? {
                table,
                index: "by_orgId_attention_updatedAt",
                equality: [open],
                field: "updatedAt",
              }
            : {
                table,
                index: "by_orgId_destinationWarehouseId_attention_updatedAt",
                equality: [
                  { field: "destinationWarehouseId", value: destination },
                  open,
                ],
                field: "updatedAt",
              },
        // The viewer's own sends are read above.
        async (row) => row.ownerUserId !== actor && (await recover(row)),
        LIST_LIMIT + 1,
      ),
    ]);
    const rows = [...owned.rows, ...others.rows].sort(
      (a, b) => a.updatedAt - b.updatedAt,
    );
    const names = nameReader(ctx);
    return {
      items: await Promise.all(
        rows.slice(0, LIST_LIMIT).map(async (row) => ({
          dispatchId: row._id,
          orderId: row.orderId,
          orderNumber: row.orderNumber,
          revision: row.revision,
          state: row.state,
          nextAction: nextAction(row),
          ...(row.failureCode === undefined
            ? {}
            : { failureCode: row.failureCode }),
          ...(row.conflict === undefined ? {} : { conflict: row.conflict }),
          owner: {
            userId: row.ownerUserId,
            name: await names(row.ownerUserId),
          },
          updatedAt: row.updatedAt,
        })),
      ),
      isDone: owned.complete && others.complete && rows.length <= LIST_LIMIT,
    };
  },
});

/* Commands -------------------------------------------------------------- */

/**
 * Queue the authorized revision for delivery to the supplier's verified
 * contact. Success means queued, not issued. One send intent exists per
 * revision: a second release, even with a fresh or expired request ID, is
 * refused rather than sending twice.
 */
export const release = mutationWithOrg({
  ...RELEASER,
  target: {
    table: "procurementOrders",
    id: ({ orderId }: { orderId: string }) => orderId,
  },
  args: {
    requestId: v.string(),
    orderId: v.string(),
    expectedRevision: v.number(),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.order.release",
        requestId,
        table: "procurementDispatches",
        fingerprint: input,
        findDurableReplay: async () => {
          const row = await ctx.tenantDb
            .byIndex<Dispatch>(
              "procurementDispatches",
              "by_orgId_releaseRequestId",
              [{ field: "releaseRequestId", value: requestId }],
            )
            .unique();
          return row?.releaseRequestHash === undefined
            ? null
            : {
                id: row._id,
                actorUserId: row.releasedByUserId ?? row.ownerUserId,
                hash: row.releaseRequestHash,
              };
        },
      },
      async (audit, fingerprint) => {
        const current = await currentOrder(
          ctx,
          input.orderId,
          input.expectedRevision,
        );
        if (!current.ok) return current;
        const { order, revision } = current.value;
        if (order.dispatchStatus === "ISSUED") return refuse("ALREADY_ISSUED");
        // Business uniqueness, independent of request replay.
        if ((await loadDispatch(ctx, order._id, revision.revision)) !== null)
          return refuse("ALREADY_RELEASED");
        const recipient = await readiness(ctx, { order, revision });
        if (!recipient.ok) return recipient;
        const paused = await pauseRefusal(ctx, order.supplierId);
        if (paused !== null) return paused;

        const dispatchId = await queueSend(ctx, scheduler(ctx), {
          order,
          revision,
          recipient: recipient.value,
          ownerUserId: ctx.tenant.actor._id,
          releasedByUserId: ctx.tenant.actor._id,
          release: { requestId, hash: fingerprint },
          now: Date.now(),
        });
        await audit(dispatchId, ["state", "recipient"]);
        return ok(dispatchId);
      },
    ),
});

const ownedArgs = {
  requestId: v.string(),
  dispatchId: v.string(),
  expectedVersion: v.number(),
};

/** A controlled retry of the same revision after a known failure. */
export const retry = mutationWithOrg({
  ...RELEASER,
  target: dispatchTarget,
  args: ownedArgs,
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.dispatch.retry",
        requestId,
        table: "procurementDispatches",
        fingerprint: input,
      },
      async (audit) => {
        const owned = await recoverableDispatch(
          ctx,
          input.dispatchId,
          input.expectedVersion,
        );
        if (!owned.ok) return owned;
        const row = owned.value;
        const next = retryDelivery(row);
        if (isRefused(next)) return refuse(next.refused);
        const target = await sendTarget(ctx, row);
        if (target === null) return refuse("STALE_REVISION");
        const recipient = await readiness(ctx, target);
        if (!recipient.ok) return recipient;
        if (recipient.value !== row.recipient)
          return refuse("RECIPIENT_CHANGED");
        const paused = await pauseRefusal(ctx, target.order.supplierId);
        if (paused !== null) return paused;
        const ownership = recoveryOwner(ctx, row);
        await writeDispatch(ctx, row, { ...next, ...ownership });
        await scheduleSend(scheduler(ctx), row._id, row.version + 1);
        await audit(row._id, ["state", ...Object.keys(ownership)]);
        return ok(row._id);
      },
    ),
});

/** Ask the provider what happened to an uncertain send. */
export const reconcile = mutationWithOrg({
  ...RELEASER,
  target: dispatchTarget,
  args: ownedArgs,
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.dispatch.reconcile",
        requestId,
        table: "procurementDispatches",
        fingerprint: input,
      },
      async (audit) => {
        const owned = await recoverableDispatch(
          ctx,
          input.dispatchId,
          input.expectedVersion,
        );
        if (!owned.ok) return owned;
        const row = owned.value;
        const checkId = crypto.randomUUID();
        const next = startCheck(row, { checkId, now: Date.now() });
        if (isRefused(next)) return refuse(next.refused);
        const ownership = recoveryOwner(ctx, row);
        await writeDispatch(ctx, row, { ...next, ...ownership });
        await scheduler(ctx).runAfter(0, checkReference, {
          dispatchId: row._id,
          checkId,
        });
        await scheduler(ctx).runAfter(
          DISPATCH_LIMITS.checkMs,
          expireCheckReference,
          {
            dispatchId: row._id,
            checkId,
          },
        );
        await audit(row._id, ["check", ...Object.keys(ownership)]);
        return ok(row._id);
      },
    ),
});

/**
 * Close a canceled send's conflict (the supplier accepted it after the
 * cancellation) or its remaining uncertainty, with the owner's note.
 */
export const acknowledge = mutationWithOrg({
  ...RELEASER,
  target: dispatchTarget,
  args: { ...ownedArgs, note: v.string() },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.dispatch.acknowledge",
        requestId,
        table: "procurementDispatches",
        fingerprint: input,
      },
      async (audit) => {
        const owned = await recoverableDispatch(
          ctx,
          input.dispatchId,
          input.expectedVersion,
        );
        if (!owned.ok) return owned;
        const row = owned.value;
        const note = text(input.note, "note", DISPATCH_LIMITS.note, true);
        if (!note.ok) return note;
        const next = acknowledgeDelivery(row);
        if (isRefused(next)) return refuse(next.refused);
        const now = Date.now();
        const ownership = recoveryOwner(ctx, row);
        await writeDispatch(
          ctx,
          row,
          {
            ...next,
            ...ownership,
            acknowledged: {
              at: now,
              byUserId: ctx.tenant.actor._id,
              ...(row.conflict === undefined ? {} : { acceptedConflict: true }),
              note: note.value!,
            },
          },
          now,
        );
        await audit(row._id, ["acknowledged", ...Object.keys(ownership)]);
        return ok(row._id);
      },
    ),
});

/* Worker seam ----------------------------------------------------------- */

/** Tenant-scoped writes for a persisted send; no session is involved. */
function storeFor(raw: MutationCtx, row: Dispatch, requestId: string): Store {
  return {
    tenantDb: createTenantDocumentAccess(
      { orgId: row.orgId, requestId },
      createMutationTenantStorage(raw, requestId),
    ),
    members: createMemberDirectory(raw.db, row.orgId),
  };
}

/**
 * Resolve the actor who most recently queued work against the live tenant,
 * membership, release grant and module entitlement, and the order's
 * destination against a warehouse-scoped membership.
 * Scheduled functions carry no session, so this is the explicit actor.
 */
export async function releaserAuthorized(
  raw: Pick<QueryCtx, "db">,
  row: Pick<Dispatch, "ownerUserId" | "orgId">,
  requestId: string,
  destinationWarehouseId?: Id<"warehouses">,
) {
  const [actor, organization] = await Promise.all([
    raw.db.get(row.ownerUserId),
    raw.db.get(row.orgId),
  ]);
  if (actor === null || organization === null) return false;
  // A persisted delegation, never a client identity or fresh-auth claim.
  const identity = {
    subject: actor.clerkUserId,
    org_id: organization.clerkOrganizationId,
    tokenIdentifier: `procurement-dispatch:${requestId}`,
    issuer: "internal-procurement-dispatch",
  };
  const resolved = await resolveTenantContext({
    requestId,
    identity,
    lookups: createConvexTenantContextLookups(raw, requestId),
  });
  if (
    !resolved.ok ||
    resolved.context.organization._id !== row.orgId ||
    resolved.context.actor._id !== row.ownerUserId
  )
    return false;
  const permission = PERMISSIONS_BY_CODE.get(
    PROCUREMENT_PERMISSION.orderRelease,
  );
  if (permission === undefined || permission.requiresStepUp) return false;
  const tenant = resolved.context;
  if (tenant.membership.scopeMode === "WAREHOUSE_SCOPED") {
    const scope =
      destinationWarehouseId === undefined
        ? null
        : await createConvexTenantContextLookups(
            raw,
            requestId,
          ).findMembershipWarehouse({
            orgId: row.orgId,
            membershipId: tenant.membership._id,
            warehouseId: destinationWarehouseId,
          });
    if (scope === null) return false;
  }
  const now = Date.now();
  const facts = await resolveAuthorizationFacts({
    permission,
    orgId: row.orgId,
    actorUserId: actor._id,
    membershipId: tenant.membership._id,
    entitlementKey: PROCUREMENT_ENTITLEMENT,
    now,
    lookups: createConvexAuthorizationLookups(raw, requestId),
  });
  return (
    facts.ok &&
    decideAuthorization({
      permission,
      actorUserId: actor._id,
      facts: facts.facts,
      policy: NO_AUTHORIZATION_POLICY_FACTS,
      now,
    }).allowed
  );
}

async function loadRow(raw: Pick<QueryCtx, "db">, dispatchId: string) {
  const id = raw.db.normalizeId("procurementDispatches", dispatchId);
  return id === null ? null : await raw.db.get(id);
}

/**
 * An automatic send queued by a release rule claims as the system: the
 * module is still enabled, the supplier still accepts automatic orders, and
 * the organization and supplier rule versions it was queued under are still
 * in force and enabled. Returns the refusal.
 */
async function policyRefusal(
  store: Store,
  automatic: NonNullable<Dispatch["automatic"]>,
  supplierId: string,
  currency: string,
) {
  if (!(await procurementEnabled(store))) return "RELEASER_UNAUTHORIZED";
  const [organization, supplier, record] = await Promise.all([
    currentRule(store, ORGANIZATION_SCOPE),
    currentRule(store, supplierId),
    store.tenantDb.get<Doc<"procurementSuppliers">>(
      "procurementSuppliers",
      supplierId,
    ),
  ]);
  if (record?.dispatchOptIn === undefined) return "SUPPLIER_NOT_OPTED_IN";
  if (record.currency !== currency || supplier?.currency !== currency)
    return "CURRENCY_MISMATCH";
  return organization?._id === automatic.organizationRule.ruleId &&
    supplier?._id === automatic.supplierRule.ruleId &&
    effectiveMode(organization.mode, supplier.mode) === "ENABLED"
    ? null
    : "RELEASE_RULE_CHANGED";
}

/** A system audit event for a transition no session made. */
export async function systemAudit(
  store: Store,
  input: {
    readonly action: string;
    readonly entityTable:
      | "procurementOrders"
      | "procurementDispatches"
      | "procurementReleaseDecisions"
      | "procurementDispatchPauses";
    readonly entityId: string;
    readonly requestId: string;
    readonly fields: readonly string[];
    readonly platformRef?: string;
  },
) {
  await store.tenantDb.insert("auditEvents", {
    occurredAt: Date.now(),
    actorKind: "SYSTEM" as const,
    actorPlatformRef: input.platformRef ?? "procurement-dispatch",
    action: input.action,
    entityTable: input.entityTable,
    entityId: input.entityId,
    outcome: "ALLOWED" as const,
    requestId: input.requestId,
    changes: input.fields.map((field) => ({ field })),
  });
}

const claimResult = v.union(
  v.null(),
  v.object({
    leaseId: v.string(),
    version: v.number(),
    leaseExpiresAt: v.number(),
    message: v.object({
      idempotencyKey: v.string(),
      attemptId: v.string(),
      to: v.string(),
      document: supplierDocumentValidator,
    }),
  }),
);

/**
 * Claim one queued send under a lease after rechecking, as the releaser,
 * everything release checked. A send that may not go now fails as known:
 * nothing reached the provider.
 */
export const claim = internalMutation({
  args: { dispatchId: v.string(), queuedVersion: v.number() },
  returns: claimResult,
  handler: async (raw, { dispatchId, queuedVersion }) => {
    const row = await loadRow(raw, dispatchId);
    if (row === null || row.state !== "QUEUED" || row.version !== queuedVersion)
      return null;
    const requestId = `dispatch-${row._id}-${row.version}`;
    const now = Date.now();
    const refuseWith = async (code: string) => {
      const patch = refuseClaim(row, code);
      if (patch !== null)
        await writeDispatch(storeFor(raw, row, requestId), row, patch, now);
      return null;
    };
    const ctx = storeFor(raw, row, requestId);
    // A reservation still held means the rule, not a person, queued it.
    const automatic =
      row.automatic?.reservation === "HELD" ? row.automatic : undefined;
    const order = await loadOrder(ctx, row.orderId);
    if (
      !(await releaserAuthorized(
        raw,
        row,
        requestId,
        order?.destinationWarehouseId,
      ))
    )
      return await refuseWith("RELEASER_UNAUTHORIZED");
    const target = await sendTarget(ctx, row);
    if (target === null) return await refuseWith("ORDER_CHANGED");
    const policy =
      automatic === undefined
        ? null
        : await policyRefusal(
            ctx,
            automatic,
            target.order.supplierId,
            target.revision.currency,
          );
    if (policy !== null) return await refuseWith(policy);
    // The pause stops new claims here, before any attempt.
    if ((await dispatchPause(ctx, target.order.supplierId)) !== null)
      return await refuseWith("DISPATCH_PAUSED");
    const recipient = await readiness(ctx, target);
    if (!recipient.ok) return await refuseWith(recipient.error.code);
    if (recipient.value !== row.recipient)
      return await refuseWith("RECIPIENT_CHANGED");
    const document = supplierDocument(target.order, target.revision);
    if ((await snapshotDigest(document)) !== row.snapshotDigest)
      return await refuseWith("SNAPSHOT_CHANGED");
    const leaseId = crypto.randomUUID();
    const patch = claimDelivery(row, {
      leaseId,
      recipient: row.recipient,
      now,
    });
    if (patch === null) return await refuseWith("RETRY_LIMIT");
    await writeDispatch(ctx, row, patch, now);
    // Recover an abandoned attempt even if the action stops after claiming.
    await raw.scheduler.runAfter(DISPATCH_LIMITS.leaseMs, expireReference, {
      dispatchId: row._id,
      leaseId,
    });
    return {
      leaseId,
      version: row.version + 1,
      leaseExpiresAt: now + DISPATCH_LIMITS.leaseMs,
      message: {
        idempotencyKey: row.idempotencyKey,
        attemptId: leaseId,
        to: row.recipient,
        document,
      },
    };
  },
});

export const sendOutcome = v.union(
  v.object({
    kind: v.literal("ACCEPTED"),
    providerMessageId: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("FAILED"), code: v.string() }),
  v.object({ kind: v.literal("UNKNOWN"), code: v.string() }),
);

/**
 * Write a settled transition; an acceptance that issues the revision does
 * so through the same finalization step as manual-send evidence.
 */
async function applySettlement(
  raw: MutationCtx,
  row: Dispatch,
  requestId: string,
  settled: { readonly patch: DeliveryPatch; readonly finalize: boolean },
  providerMessageId: string | undefined,
) {
  const store = storeFor(raw, row, requestId);
  const now = Date.now();
  let patch = settled.patch;
  if (settled.finalize) {
    const target = await sendTarget(store, row);
    const plan = target === null ? null : await planIssue(store, row.orderId);
    if (target === null || plan === null || !plan.ok)
      // The order moved on without this send: keep the acceptance as a conflict.
      patch = {
        ...patch,
        state: "CANCELED",
        conflict: "ACCEPTED_AFTER_CANCEL",
      };
    else {
      await finalizeIssue(store, plan.value, {
        order: target.order,
        revision: target.revision,
        issue: {
          method: "PROVIDER" as const,
          channel: row.channel,
          recipient: row.recipient,
          sentAt: now,
          evidenceNote: providerMessageId ?? row.idempotencyKey,
          dispatchId: row._id,
          ...(providerMessageId === undefined ? {} : { providerMessageId }),
        },
        actorUserId: row.ownerUserId,
        now,
      });
      await systemAudit(store, {
        action: "procurement.order.dispatchAccepted",
        entityTable: "procurementOrders",
        entityId: row.orderId,
        requestId,
        fields: ["dispatchStatus", "issuedRevision"],
      });
    }
  }
  await writeDispatch(store, row, patch, now);
}

const boundedMessageId = (value: string | undefined) =>
  value !== undefined && value.length > 0 && value.length <= 128
    ? value
    : undefined;
const boundedCode = (value: string) =>
  PROVIDER_CODE.test(value) ? value : "PROVIDER_ERROR";

/** Settle one provider attempt by the lease and version its claim wrote. */
export const settle = internalMutation({
  args: {
    dispatchId: v.string(),
    leaseId: v.string(),
    version: v.number(),
    outcome: sendOutcome,
  },
  returns: v.null(),
  handler: async (raw, { dispatchId, leaseId, version, outcome }) => {
    const row = await loadRow(raw, dispatchId);
    if (row === null) return null;
    const messageId =
      outcome.kind === "ACCEPTED"
        ? boundedMessageId(outcome.providerMessageId)
        : undefined;
    const settled = settleDelivery(row, {
      leaseId,
      version,
      now: Date.now(),
      outcome:
        outcome.kind === "ACCEPTED"
          ? {
              kind: "ACCEPTED",
              ...(messageId === undefined
                ? {}
                : { providerMessageId: messageId }),
            }
          : { kind: outcome.kind, code: boundedCode(outcome.code) },
    });
    if (settled === null) return null;
    await applySettlement(
      raw,
      row,
      `dispatch-${row._id}-${row.version}`,
      settled,
      messageId,
    );
    return null;
  },
});

/** A worker that never claimed the queue item never called the provider. */
export const expireQueue = internalMutation({
  args: { dispatchId: v.string(), queuedVersion: v.number() },
  returns: v.null(),
  handler: async (raw, { dispatchId, queuedVersion }) => {
    const row = await loadRow(raw, dispatchId);
    if (row === null || row.version !== queuedVersion) return null;
    const patch = refuseClaim(row, "QUEUE_EXPIRED");
    if (patch !== null)
      await writeDispatch(
        storeFor(raw, row, `dispatch-queue-${row._id}-${row.version}`),
        row,
        patch,
      );
    return null;
  },
});

/** An attempt whose lease ran out may have been accepted: reconcile it. */
export const expireLease = internalMutation({
  args: { dispatchId: v.string(), leaseId: v.string() },
  returns: v.null(),
  handler: async (raw, { dispatchId, leaseId }) => {
    const row = await loadRow(raw, dispatchId);
    if (row === null) return null;
    const now = Date.now();
    const patch = expire(row, { leaseId, now });
    if (patch !== null)
      await writeDispatch(
        storeFor(raw, row, `dispatch-${row._id}-${row.version}`),
        row,
        patch,
        now,
      );
    return null;
  },
});

/** End a status check abandoned by its action so reactive clients can retry it. */
export const expireCheck = internalMutation({
  args: { dispatchId: v.string(), checkId: v.string() },
  returns: v.null(),
  handler: async (raw, { dispatchId, checkId }) => {
    const row = await loadRow(raw, dispatchId);
    const now = Date.now();
    if (row?.check?.checkId === checkId && row.check.expiresAt <= now)
      await writeDispatch(
        storeFor(raw, row, `dispatch-check-${row._id}-${row.version}`),
        row,
        { check: undefined },
        now,
      );
    return null;
  },
});

/** The idempotency key a live status check asks the provider about. */
export const readCheck = internalQuery({
  args: { dispatchId: v.string(), checkId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ idempotencyKey: v.string(), attemptId: v.string() }),
  ),
  handler: async (ctx, { dispatchId, checkId }) => {
    const row = await loadRow(ctx, dispatchId);
    const attempt = row?.attempts.at(-1);
    const order = row === null ? null : await ctx.db.get(row.orderId);
    return row === null ||
      attempt === undefined ||
      row.check?.checkId !== checkId ||
      // eslint-disable-next-line convex/no-clock-in-query -- An expired check must not reach the provider.
      row.check.expiresAt <= Date.now() ||
      order?.orgId !== row.orgId ||
      !(await releaserAuthorized(
        ctx,
        row,
        `dispatch-check-${row._id}-${row.version}`,
        order.destinationWarehouseId,
      ))
      ? null
      : { idempotencyKey: row.idempotencyKey, attemptId: attempt.leaseId };
  },
});

export const statusAnswer = v.union(
  v.object({
    kind: v.literal("ACCEPTED"),
    providerMessageId: v.optional(v.string()),
  }),
  v.object({ kind: v.literal("NOT_FOUND") }),
  v.object({ kind: v.literal("NOT_ACCEPTED") }),
  v.object({ kind: v.literal("UNKNOWN"), code: v.string() }),
);

export const settleCheck = internalMutation({
  args: {
    dispatchId: v.string(),
    checkId: v.string(),
    outcome: statusAnswer,
  },
  returns: v.null(),
  handler: async (raw, { dispatchId, checkId, outcome }) => {
    const row = await loadRow(raw, dispatchId);
    if (row === null) return null;
    const messageId =
      outcome.kind === "ACCEPTED"
        ? boundedMessageId(outcome.providerMessageId)
        : undefined;
    const settled = checkResult(row, {
      checkId,
      now: Date.now(),
      outcome:
        outcome.kind === "ACCEPTED"
          ? {
              kind: "ACCEPTED",
              ...(messageId === undefined
                ? {}
                : { providerMessageId: messageId }),
            }
          : outcome.kind === "UNKNOWN"
            ? { kind: "UNKNOWN", code: boundedCode(outcome.code) }
            : outcome,
    });
    if (settled === null) return null;
    await applySettlement(
      raw,
      row,
      `dispatch-check-${row._id}-${row.version}`,
      settled,
      messageId,
    );
    return null;
  },
});
