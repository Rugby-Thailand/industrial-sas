/**
 * What quotations and customers' orders share: how something is refused, and
 * one idempotent command. Registers no functions.
 */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
  type CommandAnswer,
} from "../lib/idempotency";
import { appendDomainAudit } from "../lib/masterDataStore";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { fail, type Result } from "../model/result";

/* ---------- values ---------- */

type Defined<T> = {
  [Key in keyof T as undefined extends T[Key] ? never : Key]: T[Key];
} & {
  [Key in keyof T as undefined extends T[Key] ? Key : never]?: Exclude<
    T[Key],
    undefined
  >;
};
/** An object without its missing parts, for a new row or an answer. */
export const defined = <T extends object>(value: T) =>
  Object.fromEntries(
    Object.entries(value).filter(([, part]) => part !== undefined),
  ) as Defined<T>;

/** Trimmed words: `undefined` when empty, `null` when too long. */
export function words(
  value: string | undefined,
  limit: number,
): string | undefined | null {
  const text = value?.trim();
  if (!text) return undefined;
  return text.length <= limit ? text : null;
}
export const wholeNumber = (value: number, from: number, to: number) =>
  Number.isSafeInteger(value) && value >= from && value <= to;

export const todayOf = (ctx: TenantFunctionContext, now: number) =>
  businessDate(ctx.tenant.organization.settings.timezone, now);

/* ---------- a refusal ---------- */

export type Refusal = { readonly code: string; readonly field?: string };
export const refuse = (code: string, field?: string) =>
  fail<Refusal>({ code, ...(field === undefined ? {} : { field }) });

export const refusalFields = {
  code: v.string(),
  /** The part that is wrong, such as `lines.0.text`. */
  field: v.optional(v.string()),
};
/** In the answer of a command: nothing was saved. */
export const notSaved = {
  ok: v.literal(false),
  /** With `VERSION_CONFLICT`: who saved in between. */
  changedBy: v.optional(v.string()),
};

/* ---------- a command ---------- */

export const commandArgs = { requestId: v.string() };

/** What a command is called, and what it changes, for the audit. */
export interface CommandName {
  readonly operation: string;
  readonly args: { readonly requestId: string };
  readonly fields: readonly string[];
}

/**
 * One idempotent command. The same `requestId` again answers what the first
 * one answered; with other arguments, or from somebody else, it is refused.
 * `run` checks everything before its first write, so a refusal saves nothing.
 * Its `answer` is kept with the request, so it holds only what this person may
 * know. The audit names what was changed and never its value.
 */
export async function runCommand<
  Table extends "salesQuotations" | "salesOrders",
  Answer extends object,
  Refused extends Refusal,
>(
  ctx: TenantFunctionContext,
  table: Table,
  { operation, args, fields }: CommandName,
  run: (by: {
    readonly now: number;
    readonly actor: Id<"users">;
  }) => Promise<
    Result<{ readonly id: Id<Table>; readonly answer: Answer }, Refused>
  >,
) {
  const { requestId } = args;
  const refused = (error: Refused | Refusal) => ({
    ok: false as const,
    ...(defined(error) as Refused),
  });
  const actor = ctx.tenant.actor._id;
  const fingerprint = await fingerprintArguments(args);
  if (!fingerprint.ok) return refused({ code: fingerprint.error.code });
  const requestHash = fingerprint.value;
  const earlier = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation,
    requestId,
    requestHash,
  });
  if (!earlier.ok) return refused({ code: earlier.error.code });
  if (earlier.value.kind === "REPLAY") {
    const { record } = earlier.value;
    if (record.actorUserId !== actor)
      return refused({ code: "REQUEST_ARGUMENT_CONFLICT" });
    const id = await verifiedResultIdentity(record, table);
    if (id === null || record.answer === undefined)
      return refused({ code: "REPLAY_RESULT_UNVERIFIABLE" });
    return {
      ok: true as const,
      id: id as Id<Table>,
      // Nobody else writes one under this operation.
      answer: record.answer as Answer,
      replayed: true,
    };
  }

  const context = writeContextOf(ctx, { table, operation, requestId });
  const { now } = context;
  const result = await run({ now, actor });
  if (!result.ok) return refused(result.error);
  const { id, answer } = result.value;
  await appendDomainAudit(context, {
    entityTable: table,
    entityId: id,
    changes: fields.map((field) => ({ field })),
  });
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation,
    requestId,
    requestHash,
    resultRef: id,
    resultHash: await resultIdentityDigest(table, id),
    answer: answer as CommandAnswer,
    actorUserId: actor,
    now,
  });
  return { ok: true as const, id, answer, replayed: false };
}

/** With a stale save: whose save came in between, by their name. */
export async function withChangedBy<
  Outcome extends { readonly ok: boolean; readonly code?: string },
>(outcome: Outcome, whose: () => Promise<string | null | undefined>) {
  if (outcome.ok || outcome.code !== "VERSION_CONFLICT") return outcome;
  const changedBy = await whose();
  return { ...outcome, ...(changedBy ? { changedBy } : {}) };
}
