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

/**
 * An order as a command sees it. While a running order is changed that is the
 * change (`atWork`), and `running` is the order as it is agreed on.
 */
export type Order = Doc<"salesOrders"> & {
  readonly running?: Doc<"salesOrders">;
};
export type OrderVersion = Doc<"salesOrderVersions">;
type Event = Omit<
  Doc<"salesOrderEvents">,
  "_id" | "_creationTime" | "orgId" | "orderId" | "versionNo" | "kind" | "at"
>;

/**
 * `reason`: why the stock refused a job, in its own words. `packed`: so many
 * pieces are made already.
 */
export type OrderRefusal = Refusal & {
  readonly reason?: string;
  readonly packed?: number;
  readonly numbers?: { readonly wanted: number; readonly left: number };
  readonly item?: string;
};
/**
 * A refusal about an item that is not in the sent list any more has the field
 * `lines`, so it says which one by its name. `gone`: that name.
 */
export const aboutGone = <T>(
  gone: string | undefined,
  result: Result<T, OrderRefusal>,
): Result<T, OrderRefusal> =>
  result.ok || gone === undefined
    ? result
    : fail({ ...result.error, item: gone });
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
    /** A running order stays `RUNNING` while it is changed. */
    status: orderStatus,
    /** How far that change is. Its version is `versionNo` then. */
    changing: v.optional(orderStatus),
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
    /** Pieces that are packed or sent, when that is what is in the way. */
    packed: v.optional(v.number()),
    /**
     * Pieces, with `STOCK_IS_LESS`, `STOCK_NOT_ALL_SEEN`, `MORE_THAN_WAITS`,
     * `KEPT_ARE_HERE` and `HAS_LATER_DAYS`. Pallets, with `TOO_MANY_PALLETS`
     * as the `reason` of `BOXES_NOT_FREE`.
     */
    numbers: v.optional(v.object({ wanted: v.number(), left: v.number() })),
    /** With the `field` `lines`: the name of the item that was taken out. */
    item: v.optional(v.string()),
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

export const loadOrder = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  id: string,
) => ctx.tenantDb.get<Order>("salesOrders", id);

/** What a change has of its own, until it is agreed. */
const OF_A_CHANGE = [
  "status",
  "versionId",
  "versionNo",
  "asksDays",
  "items",
  "moreItems",
  "open",
  "asksLowPrice",
  "agreement",
  "agreedBy",
  "poNumber",
  "poKey",
  "cameBy",
  "pays",
] as const satisfies readonly (keyof NonNullable<Order["change"]>)[];
const isOfChange = (field: string) =>
  (OF_A_CHANGE as readonly string[]).includes(field);

/** The order that is worked on: the change of a running one, if there is one. */
export const atWork = (order: Doc<"salesOrders">): Order =>
  order.change === undefined
    ? order
    : ({
        ...order,
        ...Object.fromEntries(
          OF_A_CHANGE.map((field) => [field, order.change![field]]),
        ),
        running: order,
      } as Order);

/** Who has something to do on an order, or on a change of one. */
export const stepsOf = ({
  status,
  open,
}: Pick<Order, "status" | "open">): OrderStep[] =>
  status === "CHECK" && open.length === 0
    ? ["CONTACT"]
    : open.map(({ step }) => step);
/** An order that runs goes on while it is changed, so it waits for both. */
export const otherSteps = (order: Order): OrderStep[] =>
  order.running
    ? stepsOf(order.running)
    : order.change
      ? stepsOf(atWork(order))
      : [];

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
  readonly changing?: OrderStatus | undefined;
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
  const refused = ({
    code,
    field,
    reason,
    packed,
    numbers,
    item,
  }: OrderRefusal) => ({
    ok: false as const,
    ...defined({ code, field, reason, packed, numbers, item }),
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
      ...defined({ changing: answer.changing as OrderStatus | undefined }),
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
  const { orderId, ...done } = result.value;
  const answer = defined(done);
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
  for (const step of new Set(steps))
    if (!rows.some((row) => row.step === step))
      await ctx.tenantDb.insert("salesOrderWaits", {
        orderId,
        step,
        since: now,
      });
}

export type OrderPatch = {
  [
    Key in keyof Omit<
      Order,
      "_id" | "_creationTime" | "orgId" | "group" | "revision" | "answers"
    >
  ]?: Order[Key] | undefined;
};

/**
 * Save the row of an order. `counts` says which number goes up: a save of the
 * order, or an answer. `waitsFor` is left out while that does not change. A
 * change keeps its own part to itself until its status is `RUNNING`: then the
 * order is what the change was.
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
  const { running } = order;
  const worksOn = patch.status ?? order.status;
  const status = running?.status ?? worksOn;
  const next = {
    revision: order.revision + Number(counts === "revision"),
    answers: order.answers + Number(counts === "answers"),
  };
  await ctx.tenantDb.patch("salesOrders", order._id, {
    ...(running ? ofChange(order, patch) : patch),
    ...next,
    group: GROUP[status],
    updatedAt: now,
    updatedByUserId: actor,
  });
  // A change that is applied leaves one order, with what `waitsFor` says of it.
  const others = running && patch.status === "RUNNING" ? [] : otherSteps(order);
  if (waitsFor) await saveWaits(ctx, order._id, [...waitsFor, ...others], now);
  return {
    orderId: order._id,
    ...next,
    status,
    changing: running && worksOn !== running.status ? worksOn : undefined,
    versionNo: patch.versionNo ?? order.versionNo,
  };
}

/** What a step of a change writes on the row of its order. */
function ofChange(order: Order, patch: OrderPatch): OrderPatch {
  const all: OrderPatch = { ...order, ...patch };
  const own = Object.fromEntries(OF_A_CHANGE.map((key) => [key, all[key]]));
  const rest = Object.fromEntries(
    Object.entries(patch).filter(([key]) => !isOfChange(key)),
  );
  if (patch.status !== "RUNNING")
    return { ...rest, change: defined(own) as Order["change"] };
  const open = order.running?.agreement === "STARTED_ANYWAY";
  return {
    ...rest,
    ...own,
    // They still have to agree to what this change did not touch.
    ...(open && all.agreement === "NOT_NEEDED"
      ? { agreement: "STARTED_ANYWAY" as const }
      : {}),
    change: undefined,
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
      const saved = await loadOrder(ctx, args.orderId);
      if (saved === null) return refuse("NOT_FOUND");
      if (saved.revision !== args.expectedRevision)
        return refuse("VERSION_CONFLICT");
      // What goes of an order that runs is no part of a change of it.
      const order = action === "sendSome" ? saved : atWork(saved);
      const now = { ...order, changing: order.running !== undefined };
      if (!mayDoOrder(action, now, change.rights))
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
