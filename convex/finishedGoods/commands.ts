/**
 * The finished-goods write envelope shared by every finished-goods command
 * module (workflow, packing batches, batch management, scanning, job scans):
 * request-ID bounds, argument fingerprint, replay, DENIED/ALLOWED audit and
 * the idempotency receipt, all inside the caller's mutation transaction.
 * Move and scan operations bind the actor into the fingerprint. Business
 * checks and writes stay in each command's `run` callback.
 */
import type { Doc, Id } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import type { AuditChange } from "../lib/masterDataStore";
import type { TenantTableName } from "../lib/schemaPolicy";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { refusal, written } from "../lib/writeEnvelope";

export const failure = (code: string, field?: string, reason?: string) =>
  refusal({ code, field, reason });
export const stamp = (ctx: TenantFunctionContext) => ({
  updatedAt: Date.now(),
  updatedByUserId: ctx.tenant.actor._id,
});
export const created = (ctx: TenantFunctionContext) => ({
  ...stamp(ctx),
  createdAt: Date.now(),
  createdByUserId: ctx.tenant.actor._id,
});
export const compact = <T extends Record<string, unknown>>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );

/**
 * Opt-in for commands whose business refusals are final answers. A refusal is
 * then recorded as the request's idempotency receipt (pointing at its DENIED
 * audit event), so an exact replay returns the same refusal instead of
 * re-evaluating state that may have changed back since.
 */
export interface CommandOptions {
  readonly recordRefusals?: boolean;
  /**
   * Bind the request fingerprint to the signed-in actor, as move and scan
   * commands already do: another operator reusing the request ID gets
   * REQUEST_ARGUMENT_CONFLICT instead of this actor's answer.
   */
  readonly bindActor?: boolean;
}
const DENIAL_TABLE = "auditEvents";

/** A mutation reads the complete occupancy range before inserting a hold. Convex retries conflicting transactions. */
export async function command(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; requestId: string },
  operation: string,
  table: TenantTableName,
  run: () => Promise<
    | ReturnType<typeof refusal>
    | { documentId: string; changes?: readonly AuditChange[] }
  >,
  options: CommandOptions = {},
) {
  if (!args.requestId.trim() || args.requestId.length > 200)
    return failure("REQUEST_IDENTITY_INVALID", "requestId");
  const hash = await fingerprintArguments(
    compact(
      options.bindActor ||
        operation.startsWith("finishedGoods.move.") ||
        operation.startsWith("finishedGoods.scan.")
        ? { ...args, actorUserId: ctx.tenant.actor._id }
        : args,
    ),
  );
  if (!hash.ok) return refusal(hash.error);
  const replay = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation,
    requestId: args.requestId,
    requestHash: hash.value,
  });
  if (!replay.ok) return refusal(replay.error);
  if (replay.value.kind === "REPLAY") {
    // Job scan saves, receipts and archive/restore/purge are actor-owned: a
    // replay answers only the actor who made the original request. The
    // fingerprint itself is unchanged, so same-actor retries still replay.
    if (
      operation.startsWith("finishedGoods.jobScan.") &&
      replay.value.record.actorUserId !== ctx.tenant.actor._id
    )
      return failure("REQUEST_ARGUMENT_CONFLICT", "requestId");
    const id = await verifiedResultIdentity(replay.value.record, table);
    if (id !== null) return written({ documentId: id, replayed: true });
    const denialId = options.recordRefusals
      ? await verifiedResultIdentity(replay.value.record, DENIAL_TABLE)
      : null;
    const denial = denialId
      ? await ctx.tenantDb.get<Doc<"auditEvents">>(DENIAL_TABLE, denialId)
      : null;
    if (
      !denial ||
      denial.action !== operation ||
      denial.outcome !== "DENIED" ||
      denial.requestId !== args.requestId
    )
      return failure("REPLAY_RESULT_UNVERIFIABLE");
    const change = (field: string) =>
      denial.changes?.find((item) => item.field === field)?.to;
    const code = change("error");
    if (!code) return failure("REPLAY_RESULT_UNVERIFIABLE");
    return failure(code, change("errorField"), change("errorReason"));
  }
  const result = await run();
  if ("written" in result) {
    const { code, field, reason } = result.error as {
      code: string;
      field?: string;
      reason?: string;
    };
    const now = Date.now();
    const auditId = await ctx.tenantDb.insert("auditEvents", {
      occurredAt: now,
      actorKind: "USER",
      actorUserId: ctx.tenant.actor._id,
      action: operation,
      permissionCode: ctx.permission.code,
      entityTable: table,
      warehouseId: args.warehouseId,
      outcome: "DENIED",
      requestId: args.requestId,
      changes: [
        { field: "error", to: code },
        ...(options.recordRefusals && field !== undefined
          ? [{ field: "errorField", to: field }]
          : []),
        ...(options.recordRefusals && reason !== undefined
          ? [{ field: "errorReason", to: reason }]
          : []),
      ],
    });
    if (options.recordRefusals)
      await writeIdempotencyRecord({
        tenantDb: ctx.tenantDb,
        operation,
        requestId: args.requestId,
        requestHash: hash.value,
        resultRef: auditId,
        resultHash: await resultIdentityDigest(DENIAL_TABLE, auditId),
        actorUserId: ctx.tenant.actor._id,
        now,
      });
    return result;
  }
  const now = Date.now();
  await ctx.tenantDb.insert("auditEvents", {
    occurredAt: now,
    actorKind: "USER",
    actorUserId: ctx.tenant.actor._id,
    action: operation,
    permissionCode: ctx.permission.code,
    entityTable: table,
    entityId: result.documentId,
    warehouseId: args.warehouseId,
    outcome: "ALLOWED",
    requestId: args.requestId,
    ...(result.changes
      ? { changes: result.changes.map((change) => ({ ...change })) }
      : {}),
  });
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation,
    requestId: args.requestId,
    requestHash: hash.value,
    resultRef: result.documentId,
    resultHash: await resultIdentityDigest(table, result.documentId),
    actorUserId: ctx.tenant.actor._id,
    now,
  });
  return written({ ...result, replayed: false });
}
