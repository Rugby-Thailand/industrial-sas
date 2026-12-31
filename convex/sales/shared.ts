/**
 * What every quotation function shares: whose turn it is, one idempotent
 * command that refuses a stale save, and the history.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  checkIdempotency,
  fingerprintArguments,
  resultIdentityDigest,
  verifiedResultIdentity,
  writeIdempotencyRecord,
} from "../lib/idempotency";
import { appendDomainAudit } from "../lib/masterDataStore";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { businessDate } from "../model/finishedGoods/dailyHistory";
import { fail, ok, type Result } from "../model/result";
import {
  isOpen,
  mayDo,
  NEXT,
  STEP_PERMISSION,
  STEPS,
  whatIsSeen,
  type EventKind,
  type QuotationAction,
  type QuotationStatus,
  type Rights,
} from "../model/sales/quotations";
import { quotationStatus, type SentWay } from "./validators";

export type Quotation = Doc<"salesQuotations">;
export type Version = Doc<"salesQuotationVersions">;

export type Refusal = { readonly code: string; readonly field?: string };
export const refuse = (code: string, field?: string) =>
  fail<Refusal>({ code, ...(field === undefined ? {} : { field }) });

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

export const commandArgs = { requestId: v.string() };
export const quotationArgs = {
  ...commandArgs,
  quotationId: v.id("salesQuotations"),
  /** The `revision` the person was looking at. */
  expectedRevision: v.number(),
};
export const onQuotation = {
  table: "salesQuotations",
  id: ({ quotationId }: { quotationId: string }) => quotationId,
} as const;

export const outcome = v.union(
  v.object({
    ok: v.literal(true),
    quotationId: v.id("salesQuotations"),
    /** Send this with the next save. */
    revision: v.number(),
    status: quotationStatus,
    versionNo: v.number(),
    /** The same request again: nothing was done a second time. */
    replayed: v.boolean(),
  }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    /** The part that is wrong, such as `lines.0.text`. */
    field: v.optional(v.string()),
    /** With `VERSION_CONFLICT`: who saved in between. */
    changedBy: v.optional(v.string()),
  }),
);

/** The steps this person has a role for. */
export async function rightsOf(ctx: TenantFunctionContext): Promise<Rights> {
  const granted = new Set(
    await grantedPermissionsAmong(ctx, Object.values(STEP_PERMISSION)),
  );
  return new Set(STEPS.filter((step) => granted.has(STEP_PERMISSION[step])));
}

export const todayOf = (ctx: TenantFunctionContext, now: number) =>
  businessDate(ctx.tenant.organization.settings.timezone, now);

export const loadQuotation = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Quotation>("salesQuotations", id);

export async function loadVersion(
  ctx: TenantFunctionContext,
  { versionId }: Pick<Quotation, "versionId">,
): Promise<Version> {
  const version =
    versionId === undefined
      ? null
      : await ctx.tenantDb.get<Version>("salesQuotationVersions", versionId);
  if (version === null) throw new Error("A quotation has no current version");
  return version;
}

/** What this person gets of one version; `null` is not theirs to open. */
export const seenBy = (
  rights: Rights,
  quotation: Pick<Quotation, "costAsked">,
  version: Pick<Version, "readyAt">,
) =>
  whatIsSeen(rights, {
    costAsked: quotation.costAsked,
    priceFinished: version.readyAt !== undefined,
  });

/** Who is on the other side of a command, and when. */
export interface Change {
  readonly rights: Rights;
  readonly now: number;
  readonly actor: Id<"users">;
  /** One line of the history of a quotation. */
  readonly log: (
    quotation: Pick<Quotation, "_id" | "versionNo">,
    kind: EventKind,
    more?: { readonly text?: string | undefined; readonly way?: SentWay },
  ) => Promise<void>;
}
interface Done {
  readonly quotationId: Id<"salesQuotations">;
  readonly revision: number;
  readonly status: QuotationStatus;
  readonly versionNo: number;
}

/**
 * One idempotent command. The same `requestId` again answers what the first
 * one answered; with other arguments, or from somebody else, it is refused.
 * `run` checks everything before its first write, so a refusal saves nothing.
 * The audit names what was changed and never its value.
 */
export async function runSalesCommand(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly args: { readonly requestId: string };
    readonly fields: readonly string[];
  },
  run: (change: Change) => Promise<Result<Done, Refusal>>,
) {
  const { operation, args } = input;
  const { requestId } = args;
  const refused = ({ code, field }: Refusal) => ({
    ok: false as const,
    code,
    ...(field === undefined ? {} : { field }),
  });
  const actor = ctx.tenant.actor._id;
  const fingerprint = await fingerprintArguments(args);
  if (!fingerprint.ok) return refused(fingerprint.error);
  const earlier = await checkIdempotency({
    tenantDb: ctx.tenantDb,
    operation,
    requestId,
    requestHash: fingerprint.value,
  });
  if (!earlier.ok) return refused(earlier.error);
  if (earlier.value.kind === "REPLAY") {
    const { record } = earlier.value;
    if (record.actorUserId !== actor)
      return refused({ code: "REQUEST_ARGUMENT_CONFLICT" });
    const id = await verifiedResultIdentity(record, "salesQuotations");
    if (id === null || record.answer === undefined)
      return refused({ code: "REPLAY_RESULT_UNVERIFIABLE" });
    return {
      ok: true as const,
      quotationId: id as Id<"salesQuotations">,
      revision: record.answer.revision as number,
      status: record.answer.status as QuotationStatus,
      versionNo: record.answer.versionNo as number,
      replayed: true,
    };
  }

  const context = writeContextOf(ctx, {
    table: "salesQuotations",
    operation,
    requestId,
  });
  const result = await run({
    rights: await rightsOf(ctx),
    now: context.now,
    actor,
    log: async (quotation, kind, more = {}) => {
      await ctx.tenantDb.insert(
        "salesQuotationEvents",
        defined({
          quotationId: quotation._id,
          versionNo: quotation.versionNo,
          kind,
          text: more.text,
          way: more.way,
          byUserId: actor,
          at: context.now,
        }),
      );
    },
  });
  if (!result.ok) return refused(result.error);
  const { quotationId, revision, status, versionNo } = result.value;
  await appendDomainAudit(context, {
    entityTable: "salesQuotations",
    entityId: quotationId,
    changes: input.fields.map((field) => ({ field })),
  });
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation,
    requestId,
    requestHash: fingerprint.value,
    resultRef: quotationId,
    resultHash: await resultIdentityDigest("salesQuotations", quotationId),
    answer: { revision, status, versionNo },
    actorUserId: actor,
    now: context.now,
  });
  return {
    ok: true as const,
    quotationId,
    revision,
    status,
    versionNo,
    replayed: false,
  };
}

/** `undefined` takes a field away. */
type Patch<T> = { [Key in keyof T]?: T[Key] | undefined };
type HeadPatch = Patch<
  Omit<
    Quotation,
    | "_id"
    | "_creationTime"
    | "orgId"
    | "waitsFor"
    | "waitsSince"
    | "open"
    | "revision"
    | "updatedAt"
    | "updatedByUserId"
  >
>;

/** Save the row of a quotation: its turn follows from its status. */
export async function saveQuotation(
  ctx: TenantFunctionContext,
  quotation: Quotation,
  { now, actor }: Pick<Change, "now" | "actor">,
  patch: HeadPatch,
): Promise<Done> {
  const status = patch.status ?? quotation.status;
  const revision = quotation.revision + 1;
  await ctx.tenantDb.patch("salesQuotations", quotation._id, {
    ...patch,
    waitsFor: NEXT[status],
    open: isOpen(status),
    ...(status === quotation.status ? {} : { waitsSince: now }),
    revision,
    updatedAt: now,
    updatedByUserId: actor,
  });
  return {
    quotationId: quotation._id,
    revision,
    status,
    versionNo: patch.versionNo ?? quotation.versionNo,
  };
}

/**
 * One step on one quotation. Refused, in this order: it is not this person's
 * to open, somebody saved it since they looked, or the step is over.
 */
export async function changeQuotation(
  ctx: TenantFunctionContext,
  input: {
    readonly action: QuotationAction;
    /** For the audit, when it undoes a part of the step. */
    readonly name?: string;
    readonly args: {
      readonly requestId: string;
      readonly quotationId: Id<"salesQuotations">;
      readonly expectedRevision: number;
    };
    readonly fields?: readonly string[];
  },
  run: (
    change: Change & {
      readonly quotation: Quotation;
      readonly version: Version;
    },
  ) => Promise<Result<HeadPatch, Refusal>>,
) {
  const { action, args, fields = [] } = input;
  const answer = await runSalesCommand(
    ctx,
    {
      operation: `sales.quotation.${input.name ?? action}`,
      args,
      fields: ["status", ...fields],
    },
    async (change) => {
      const quotation = await loadQuotation(ctx, args.quotationId);
      if (quotation === null) return refuse("NOT_FOUND");
      const version = await loadVersion(ctx, quotation);
      if (seenBy(change.rights, quotation, version) === null)
        return refuse("NOT_FOUND");
      if (quotation.revision !== args.expectedRevision)
        return refuse("VERSION_CONFLICT");
      if (!mayDo(action, quotation.status, change.rights))
        return refuse("STEP_IS_OVER");
      const patch = await run({ ...change, quotation, version });
      return patch.ok
        ? ok(await saveQuotation(ctx, quotation, change, patch.value))
        : patch;
    },
  );
  if (answer.ok || answer.code !== "VERSION_CONFLICT") return answer;
  const saved = await loadQuotation(ctx, args.quotationId);
  const changedBy =
    saved && (await ctx.members.displayName(saved.updatedByUserId));
  return { ...answer, ...(changedBy ? { changedBy } : {}) };
}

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
