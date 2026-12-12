/**
 * The save mechanics every dashboard customization command shares, after the
 * Home quick menu (`convex/workspace/quickMenus.ts`): a client `requestId`,
 * the version the editor started from, and a receipt that lets a retried
 * request get its first answer back instead of saving twice. Registers no
 * functions.
 */
import {
  checkIdempotency,
  fingerprintArguments,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import {
  DASHBOARD_REQUEST_ID,
  MAX_DASHBOARD_VERSION,
} from "../model/dashboard/layout";

export type CommandRefusalCode =
  | "REQUEST_ID_INVALID"
  | "VERSION_INVALID"
  | "VERSION_LIMIT"
  | "REQUEST_ARGUMENT_CONFLICT"
  | "REPLAY_UNVERIFIABLE";

export const refuse = <Code extends string, Extra extends object = object>(
  code: Code,
  extra?: Extra,
) => ({ ok: false as const, code, ...(extra ?? ({} as Extra)) });

/** Static bounds; reads nothing. */
export function commandProblem(args: {
  readonly requestId: string;
  readonly expectedVersion: number;
}): CommandRefusalCode | null {
  if (!DASHBOARD_REQUEST_ID.test(args.requestId)) return "REQUEST_ID_INVALID";
  if (!Number.isSafeInteger(args.expectedVersion) || args.expectedVersion < 0)
    return "VERSION_INVALID";
  if (args.expectedVersion >= MAX_DASHBOARD_VERSION) return "VERSION_LIMIT";
  return null;
}

/** Whether the caller also holds Configure (shared views). */
export async function canConfigure(ctx: TenantFunctionContext) {
  const granted = await grantedPermissionsAmong(ctx, [
    CODE.inventoryDashboard.update,
  ]);
  return granted.length > 0;
}

interface Command {
  /** e.g. `dashboard.layout.save`; namespaced per actor below. */
  readonly operation: string;
  readonly requestId: string;
  /** Everything the request asked for, so a reused ID with other input conflicts. */
  readonly payload: unknown;
}

const operationOf = (ctx: TenantFunctionContext, command: Command) =>
  `${command.operation}:${ctx.tenant.actor._id}`;

async function requestHashOf(ctx: TenantFunctionContext, command: Command) {
  const hash = await fingerprintArguments({
    actorUserId: ctx.tenant.actor._id,
    operation: command.operation,
    requestId: command.requestId,
    payload: command.payload,
  });
  return hash.ok ? hash.value : null;
}

/** Binds what cannot change after the write, so a replay needs no row read. */
async function receiptHashOf(
  requestHash: string,
  documentId: string,
  version: number,
) {
  const hash = await fingerprintArguments({ requestHash, documentId, version });
  return hash.ok ? hash.value : null;
}

export type Replay =
  | { readonly kind: "FRESH" }
  | { readonly kind: "REFUSED"; readonly code: CommandRefusalCode }
  | {
      readonly kind: "CONFIRMED";
      readonly documentId: string;
      readonly version: number;
    };

/**
 * The verified answer this actor already got for the request, or FRESH.
 * `version` is what a committed save wrote (its expected version + 1).
 * Runs before version and permission checks: an answered request keeps its
 * answer even after a later save.
 */
export async function replayOf(
  ctx: TenantFunctionContext,
  command: Command,
  version: number,
): Promise<Replay> {
  const requestHash = await requestHashOf(ctx, command);
  if (requestHash === null)
    return { kind: "REFUSED", code: "REQUEST_ARGUMENT_CONFLICT" };
  const decision = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation: operationOf(ctx, command),
    requestId: command.requestId,
    requestHash,
  });
  if (!decision.ok)
    return { kind: "REFUSED", code: "REQUEST_ARGUMENT_CONFLICT" };
  if (decision.value.kind === "FRESH") return { kind: "FRESH" };
  const record = decision.value.record;
  if (
    record.status !== "SUCCEEDED" ||
    record.actorUserId !== ctx.tenant.actor._id ||
    record.resultRef === undefined
  )
    return { kind: "REFUSED", code: "REPLAY_UNVERIFIABLE" };
  const expected = await receiptHashOf(requestHash, record.resultRef, version);
  return expected !== null && expected === record.resultHash
    ? { kind: "CONFIRMED", documentId: record.resultRef, version }
    : { kind: "REFUSED", code: "REPLAY_UNVERIFIABLE" };
}

/** Records the receipt in the same transaction as the write. */
export async function recordReceipt(
  ctx: TenantFunctionContext,
  command: Command,
  documentId: string,
  version: number,
  now: number,
) {
  const requestHash = await requestHashOf(ctx, command);
  const resultHash =
    requestHash === null
      ? null
      : await receiptHashOf(requestHash, documentId, version);
  // Both were computable in replayOf for the same input; failing rolls back.
  if (requestHash === null || resultHash === null)
    throw new Error("Dashboard receipt could not be fingerprinted.");
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation: operationOf(ctx, command),
    requestId: command.requestId,
    requestHash,
    resultRef: documentId,
    resultHash,
    actorUserId: ctx.tenant.actor._id,
    now,
  });
}
