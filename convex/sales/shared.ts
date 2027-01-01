/**
 * What every quotation function shares: whose turn it is, one idempotent
 * command that refuses a stale save, and the history.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import {
  isOpen,
  mayDo,
  NEXT,
  seesProfit,
  shownStatus,
  STEP_PERMISSION,
  STEPS,
  whatIsSeen,
  type EventKind,
  type QuotationAction,
  type QuotationStatus,
  type Rights,
} from "../model/sales/quotations";
import {
  commandArgs,
  defined,
  notSaved,
  refusalFields,
  refuse,
  runCommand,
  withChangedBy,
  type CommandName,
  type Refusal,
} from "./common";
import { NO_NAME } from "./lists";
import { quotationStatus, type SentWay } from "./validators";

export type Quotation = Doc<"salesQuotations">;
export type Version = Doc<"salesQuotationVersions">;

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
  v.object({ ...notSaved, ...refusalFields }),
);

/** The steps this person has a role for. */
export async function rightsOf(ctx: TenantFunctionContext): Promise<Rights> {
  const granted = new Set(
    await grantedPermissionsAmong(ctx, Object.values(STEP_PERMISSION)),
  );
  return new Set(STEPS.filter((step) => granted.has(STEP_PERMISSION[step])));
}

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
    more?: {
      readonly text?: string | undefined;
      readonly way?: SentWay;
      /** Whose step it was, when somebody else finished it. */
      readonly of?: Id<"users">;
    },
  ) => Promise<void>;
}
/** Writes the history in the name of one person, or of the customer. */
export const historyOf =
  (
    ctx: Pick<TenantFunctionContext, "tenantDb">,
    at: number,
    who: { readonly byUserId: Id<"users"> } | { readonly byLink: true },
  ): Change["log"] =>
  async (quotation, kind, { text, way, of } = {}) => {
    await ctx.tenantDb.insert(
      "salesQuotationEvents",
      defined({
        quotationId: quotation._id,
        versionNo: quotation.versionNo,
        kind,
        text,
        way,
        ...(of ? { byUserId: of } : who),
        at,
      }),
    );
  };
interface Done {
  readonly quotationId: Id<"salesQuotations">;
  readonly revision: number;
  readonly status: QuotationStatus;
  readonly versionNo: number;
}

/** One idempotent command on a quotation: see `runCommand`. */
export async function runSalesCommand(
  ctx: TenantFunctionContext,
  name: CommandName,
  run: (change: Change) => Promise<Result<Done, Refusal>>,
) {
  const done = await runCommand(
    ctx,
    "salesQuotations",
    name,
    async ({ now, actor }) => {
      const rights = await rightsOf(ctx);
      const log = historyOf(ctx, now, { byUserId: actor });
      const result = await run({ rights, now, actor, log });
      if (!result.ok) return result;
      const { quotationId: id, revision, versionNo } = result.value;
      const status = shownStatus(result.value.status, rights);
      return ok({ id, answer: { revision, status, versionNo } });
    },
  );
  if (!done.ok) return done;
  const { id: quotationId, answer, replayed } = done;
  return { ok: true as const, quotationId, ...answer, replayed };
}

/** What the customer is called here, for what they did by their link. */
export const customerName = async (
  ctx: TenantFunctionContext,
  { customerId }: Pick<Quotation, "customerId">,
) =>
  (await ctx.tenantDb.get<Doc<"customers">>("customers", customerId))?.name ??
  NO_NAME;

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
    | "shownSince"
    | "open"
    | "revision"
    | "updatedAt"
    | "updatedByUserId"
  >
>;

/** Nothing of the quotation itself changed, so nobody's open page goes stale. */
export const unchanged = (quotation: Quotation): Done => ({
  quotationId: quotation._id,
  revision: quotation.revision,
  status: quotation.status,
  versionNo: quotation.versionNo,
});

const NOBODY: Rights = new Set();
/** Since when it waits, for people who are not told of a low price. */
const shownSinceOf = (quotation: Quotation) =>
  quotation.shownSince ?? quotation.waitsSince;

/** Whose turn it is, in the words of who reads it (`shownStatus`). */
export function turnOf(quotation: Quotation, rights: Rights) {
  const status = shownStatus(quotation.status, rights);
  return {
    status,
    // A message that did not go turns it by hand (`noteFailure`).
    waitsFor: status === quotation.status ? quotation.waitsFor : NEXT[status],
    waitsSince: seesProfit(rights)
      ? quotation.waitsSince
      : shownSinceOf(quotation),
  };
}

/** Save the row of a quotation: its turn follows from its status. */
export async function saveQuotation(
  ctx: TenantFunctionContext,
  quotation: Quotation,
  /** Without an actor it is the customer, by the link. */
  { now, actor }: { readonly now: number; readonly actor?: Id<"users"> },
  patch: HeadPatch,
): Promise<Done> {
  const status = patch.status ?? quotation.status;
  const waitsSince = status === quotation.status ? quotation.waitsSince : now;
  const shownSince =
    shownStatus(status, NOBODY) === shownStatus(quotation.status, NOBODY)
      ? shownSinceOf(quotation)
      : now;
  const revision = quotation.revision + 1;
  await ctx.tenantDb.patch("salesQuotations", quotation._id, {
    shownByUserId: undefined,
    ...patch,
    waitsFor: NEXT[status],
    open: isOpen(status),
    waitsSince,
    shownSince: shownSince === waitsSince ? undefined : shownSince,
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
  return withChangedBy(answer, async () => {
    const saved = await loadQuotation(ctx, args.quotationId);
    if (!saved) return undefined;
    const by =
      (seesProfit(await rightsOf(ctx)) ? undefined : saved.shownByUserId) ??
      saved.updatedByUserId;
    return by ? ctx.members.displayName(by) : customerName(ctx, saved);
  });
}
