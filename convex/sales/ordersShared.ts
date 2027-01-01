/**
 * What every function of an order shares: one idempotent command, the row of
 * the order with who it waits for, and the history.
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
import { fail, type Result } from "../model/result";
import {
  GROUP,
  mayDoOrder,
  ORDER_STEP_PERMISSION,
  ORDER_STEPS,
  type OrderAction,
  type OrderEventKind,
  type OrderRights,
  type OrderStatus,
  type OrderStep,
} from "../model/sales/orders";
import { orderStatus } from "./ordersValidators";
import { defined, refuse, type Refusal } from "./shared";

export type Order = Doc<"salesOrders">;
export type OrderVersion = Doc<"salesOrderVersions">;
type Event = Omit<
  Doc<"salesOrderEvents">,
  "_id" | "_creationTime" | "orgId" | "orderId" | "versionNo" | "kind" | "at"
>;

/** `reason`: why the stock refused a job, in its own words. */
export type OrderRefusal = Refusal & {
  readonly reason?: string;
  readonly numbers?: { readonly wanted: number; readonly left: number };
};
/** So many were asked for, and so many there are. In pieces. */
export const tooFew = (
  code: string,
  field: string,
  numbers: { readonly wanted: number; readonly left: number },
) => fail<OrderRefusal>({ code, field, numbers });

export const orderCommandArgs = { requestId: v.string() };
export const orderArgs = {
  ...orderCommandArgs,
  orderId: v.id("salesOrders"),
  /** The `revision` the person was looking at. */
  expectedRevision: v.number(),
};
export const onOrder = {
  table: "salesOrders",
  id: ({ orderId }: { orderId: string }) => orderId,
} as const;

export const orderOutcome = v.union(
  v.object({
    ok: v.literal(true),
    orderId: v.id("salesOrders"),
    /** Send these with the next save, and both to confirm. */
    revision: v.number(),
    answers: v.number(),
    status: orderStatus,
    versionNo: v.number(),
    /** The same request again: nothing was done a second time. */
    replayed: v.boolean(),
  }),
  v.object({
    ok: v.literal(false),
    code: v.string(),
    /** The part that is wrong, such as `lines.0.text`. */
    field: v.optional(v.string()),
    reason: v.optional(v.string()),
    /** Pieces, with `STOCK_IS_LESS`, `MORE_THAN_WAITS` and `KEPT_ARE_HERE`. */
    numbers: v.optional(v.object({ wanted: v.number(), left: v.number() })),
    /** With `VERSION_CONFLICT`: who saved in between. */
    changedBy: v.optional(v.string()),
  }),
);

export async function orderRightsOf(
  ctx: TenantFunctionContext,
): Promise<OrderRights> {
  const granted = new Set(
    await grantedPermissionsAmong(ctx, Object.values(ORDER_STEP_PERMISSION)),
  );
  return new Set(
    ORDER_STEPS.filter((step) => granted.has(ORDER_STEP_PERMISSION[step])),
  );
}

export const loadOrder = (ctx: TenantFunctionContext, id: string) =>
  ctx.tenantDb.get<Order>("salesOrders", id);

export async function loadOrderVersion(
  ctx: TenantFunctionContext,
  { versionId }: Pick<Order, "versionId">,
): Promise<OrderVersion> {
  const version =
    versionId === undefined
      ? null
      : await ctx.tenantDb.get<OrderVersion>("salesOrderVersions", versionId);
  if (version === null) throw new Error("An order has no current version");
  return version;
}

export interface OrderChange {
  readonly rights: OrderRights;
  readonly now: number;
  readonly actor: Id<"users">;
  readonly log: (
    order: Pick<Order, "_id" | "versionNo">,
    kind: OrderEventKind,
    more?: { [Key in keyof Event]?: Event[Key] | undefined },
  ) => Promise<void>;
}
export interface OrderDone {
  readonly orderId: Id<"salesOrders">;
  readonly revision: number;
  readonly answers: number;
  readonly status: OrderStatus;
  readonly versionNo: number;
}

/**
 * One idempotent command. The same `requestId` again answers what the first
 * one answered; with other arguments, or from somebody else, it is refused.
 * The audit names what was changed and never its value.
 */
export async function runOrderCommand(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly args: { readonly requestId: string };
    readonly fields: readonly string[];
  },
  run: (change: OrderChange) => Promise<Result<OrderDone, OrderRefusal>>,
) {
  const { args, fields } = input;
  const { requestId } = args;
  const operation = `sales.order.${input.operation}`;
  const refused = ({ code, field, reason, numbers }: OrderRefusal) => ({
    ok: false as const,
    ...defined({ code, field, reason, numbers }),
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
    const id = await verifiedResultIdentity(record, "salesOrders");
    const { answer } = record;
    if (id === null || answer === undefined)
      return refused({ code: "REPLAY_RESULT_UNVERIFIABLE" });
    return {
      ok: true as const,
      orderId: id as Id<"salesOrders">,
      revision: answer.revision as number,
      answers: answer.answers as number,
      status: answer.status as OrderStatus,
      versionNo: answer.versionNo as number,
      replayed: true,
    };
  }

  const context = writeContextOf(ctx, {
    table: "salesOrders",
    operation,
    requestId,
  });
  const result = await run({
    rights: await orderRightsOf(ctx),
    now: context.now,
    actor,
    log: async (order, kind, more = {}) => {
      await ctx.tenantDb.insert("salesOrderEvents", {
        ...defined(more),
        orderId: order._id,
        versionNo: order.versionNo,
        kind,
        byUserId: actor,
        at: context.now,
      });
    },
  });
  if (!result.ok) return refused(result.error);
  const { orderId, ...answer } = result.value;
  await appendDomainAudit(context, {
    entityTable: "salesOrders",
    entityId: orderId,
    changes: fields.map((field) => ({ field })),
  });
  await writeIdempotencyRecord({
    tenantDb: ctx.tenantDb,
    operation,
    requestId,
    requestHash,
    resultRef: orderId,
    resultHash: await resultIdentityDigest("salesOrders", orderId),
    answer: { ...answer },
    actorUserId: actor,
    now: context.now,
  });
  return { ok: true as const, orderId, ...answer, replayed: false };
}

/** The steps an order waits for. One it waited for already keeps its time. */
export async function saveWaits(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  orderId: Id<"salesOrders">,
  steps: readonly OrderStep[],
  now: number,
) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"salesOrderWaits">>("salesOrderWaits", "by_orgId_orderId", [
      { field: "orderId", value: orderId },
    ])
    .all(ORDER_STEPS.length);
  for (const row of rows)
    if (!steps.includes(row.step))
      await ctx.tenantDb.delete("salesOrderWaits", row._id);
  for (const step of steps)
    if (!rows.some((row) => row.step === step))
      await ctx.tenantDb.insert("salesOrderWaits", {
        orderId,
        step,
        since: now,
      });
}

type OrderPatch = {
  [
    Key in keyof Omit<
      Order,
      "_id" | "_creationTime" | "orgId" | "group" | "revision" | "answers"
    >
  ]?: Order[Key] | undefined;
};

/**
 * Save the row of an order. `counts` says which number goes up: a save of the
 * order, or an answer. `waitsFor` is left out while that does not change.
 */
export async function saveOrder(
  ctx: TenantFunctionContext,
  order: Order,
  { now, actor }: Pick<OrderChange, "now" | "actor">,
  patch: OrderPatch,
  {
    counts = "revision",
    waitsFor,
  }: {
    readonly counts?: "revision" | "answers";
    readonly waitsFor?: readonly OrderStep[];
  } = {},
): Promise<OrderDone> {
  const status = patch.status ?? order.status;
  const next = {
    revision: order.revision + Number(counts === "revision"),
    answers: order.answers + Number(counts === "answers"),
  };
  await ctx.tenantDb.patch("salesOrders", order._id, {
    ...patch,
    ...next,
    group: GROUP[status],
    updatedAt: now,
    updatedByUserId: actor,
  });
  if (waitsFor) await saveWaits(ctx, order._id, waitsFor, now);
  return {
    orderId: order._id,
    ...next,
    status,
    versionNo: patch.versionNo ?? order.versionNo,
  };
}

/** With a stale save: whose save came in between. */
export async function withChangedBy<
  Outcome extends { readonly ok: boolean; readonly code?: string },
>(
  ctx: TenantFunctionContext,
  outcome: Outcome,
  whose: () => Promise<Id<"users"> | undefined>,
) {
  if (outcome.ok || outcome.code !== "VERSION_CONFLICT") return outcome;
  const userId = await whose();
  const changedBy = userId && (await ctx.members.displayName(userId));
  return { ...outcome, ...(changedBy ? { changedBy } : {}) };
}

/**
 * One step of Customer contact on one order. Refused, in this order: it is not
 * there, somebody saved it since they looked, or the step is over. `run`
 * checks everything before its first write, so a refusal saves nothing.
 */
export async function changeOrder(
  ctx: TenantFunctionContext,
  input: {
    readonly action: OrderAction;
    /** For the audit, when one action has several functions. */
    readonly name?: string;
    readonly args: {
      readonly requestId: string;
      readonly orderId: Id<"salesOrders">;
      readonly expectedRevision: number;
    };
    readonly fields?: readonly string[];
  },
  run: (
    change: OrderChange & {
      readonly order: Order;
      readonly version: OrderVersion;
    },
  ) => Promise<Result<OrderDone, OrderRefusal>>,
) {
  const { action, name = action, args, fields = ["status"] } = input;
  const answer = await runOrderCommand(
    ctx,
    { operation: name, args, fields },
    async (change) => {
      const order = await loadOrder(ctx, args.orderId);
      if (order === null) return refuse("NOT_FOUND");
      if (order.revision !== args.expectedRevision)
        return refuse("VERSION_CONFLICT");
      if (!mayDoOrder(action, order, change.rights))
        return refuse("STEP_IS_OVER");
      const version = await loadOrderVersion(ctx, order);
      return run({ ...change, order, version });
    },
  );
  return withChangedBy(
    ctx,
    answer,
    async () => (await loadOrder(ctx, args.orderId))?.updatedByUserId,
  );
}
