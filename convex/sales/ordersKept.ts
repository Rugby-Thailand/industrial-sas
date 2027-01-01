/**
 * Boxes that are ready and wait until the customer needs them. After some days
 * the order comes back to Customer contact, who asks them, sends some, or
 * keeps the boxes until a day.
 *
 * No query looks at the clock and nothing goes through all orders. Stock tells
 * an order when something of it was packed or left (`ordersClosing.follow`);
 * `settle` then starts the time of a line whose boxes are ready, and asks for
 * one call at the end of it.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { mintRequestId } from "../lib/requestId";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { CODE } from "../model/authorization/featureRegistry";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, isIsoDate, MS_PER_MINUTE } from "../model/hr/calendar";
import { ok } from "../model/result";
import {
  daysAfter,
  DELIVERY_LIMITS,
  REMIND_DAYS,
} from "../model/sales/deliveries";
import {
  ORDER_LIMITS as LIMITS,
  ORDER_STEPS,
  amountOf,
  quantityOf,
  type OrderStep,
} from "../model/sales/orders";
import { defined, refuse, todayOf } from "./common";
import { readSettings } from "./content";
import { shortText, type QuestionRow } from "./ordersContent";
import {
  isKeeping,
  readProgress,
  toPack,
  type LineProgress,
  type Send,
} from "./ordersProgress";
import {
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  otherSteps,
  saveOrder,
  saveWaits,
  type Order,
} from "./ordersShared";

export type Kept = Doc<"salesOrderKept">;
/** A person's step has it, and a call that the app asked for (`tenantOf`). */
type Tenant = Pick<TenantFunctionContext, "tenantDb" | "scheduler"> & {
  readonly tenant: {
    readonly organization: { readonly _id: Id<"organizations"> };
  };
};
/** `actor`: nobody, when only the time of a reminder is over. */
type Step = { readonly now: number; readonly actor?: Id<"users"> | undefined };

export const readKept = (
  { tenantDb }: Pick<Tenant, "tenantDb">,
  orderId: Id<"salesOrders">,
): Promise<readonly Kept[]> =>
  tenantDb
    .byIndex<Kept>("salesOrderKept", "by_orgId_orderId_line", [
      { field: "orderId", value: orderId },
    ])
    .all(LIMITS.lines);

export const remindDaysOf = async (ctx: Pick<Tenant, "tenantDb">) =>
  (await readSettings(ctx))?.remindDays ?? REMIND_DAYS;

/** Boxes of it wait here, and nothing of them is still to be made. */
export const isReady = ({ waits, here, keeping }: LineProgress) => {
  const open = keeping.filter(isKeeping);
  return waits > 0 && here > 0 && open.every((job) => toPack(job) === 0);
};
/** All that has a day left, and the rest is not worked on. */
export function onlyWaits(lines: readonly LineProgress[]) {
  const tracked = lines.filter((line) => line.tracked || line.line.whenNeeded);
  return (
    tracked.some(({ waits }) => waits > 0) &&
    tracked.every(
      ({ parts, keeping }) =>
        parts.every(({ state }) => state === "LEFT" || state === "ARRIVED") &&
        keeping.filter(isKeeping).every((job) => toPack(job) === 0),
    )
  );
}

/* ---------- what the Planner was asked about ---------- */

const SEND = "send:";
export const sendKey = (no: number) => `${SEND}${no}`;
export const isSendKey = (key: string) => key.startsWith(SEND);

/** What of each asked delivery can still go. The last one asked gives first. */
export function askedOf({ parts, over }: LineProgress) {
  const asked = parts
    .filter(({ state }) => state === "ASKED")
    .map(({ of }) => of as Send)
    .sort((a, b) => b.no - a.no);
  let less = over;
  return asked.map((send) => {
    const was = amountOf(send.quantity);
    const amount = Math.max(0, was - less);
    less -= was - amount;
    return { send, was, amount };
  });
}

/**
 * A delivery that came later has only this much. Without anything it does not
 * go any more, and nobody is asked about it.
 */
export async function endSend(
  ctx: Pick<Tenant, "tenantDb">,
  { _id, orderId, no, state }: Send,
  amount: number,
) {
  const quantity = quantityOf(amount);
  const question =
    state === "ASKED" &&
    (await ctx.tenantDb
      .byIndex<QuestionRow>("salesOrderQuestions", "by_orgId_orderId_key", [
        { field: "orderId", value: orderId },
        { field: "key", value: sendKey(no) },
      ])
      .unique());
  if (question && amount > 0)
    // Somebody who still sees the old number has to look again.
    await ctx.tenantDb.patch("salesOrderQuestions", question._id, {
      send: { ...question.send!, quantity },
      revision: question.revision + 1,
    });
  else if (question)
    await ctx.tenantDb.delete("salesOrderQuestions", question._id);
  await ctx.tenantDb.patch(
    "salesOrderSends",
    _id,
    amount > 0 ? { quantity } : { state: "TAKEN_BACK" },
  );
}

/** What the history and the Planner's question say of a later delivery. */
export const sendFacts = ({
  no,
  quantity,
  on,
  place,
}: Pick<Send, "no" | "quantity" | "on" | "place">) =>
  defined({ no, quantity, on, place });

/**
 * Less of an item waits than was asked about: then less of it is asked, or
 * none, and the history says it.
 */
async function askForLess(
  ctx: Tenant,
  order: Parameters<typeof settle>[1],
  lines: LineProgress[],
  { now, actor }: Step,
) {
  const less = lines.flatMap((line) =>
    askedOf(line)
      .filter(({ was, amount }) => amount < was)
      .map((one) => ({ ...one, item: shortText(line.line.text) })),
  );
  if (less.length === 0) return lines;
  for (const { send, amount, item } of less) {
    await endSend(ctx, send, amount);
    await ctx.tenantDb.insert("salesOrderEvents", {
      orderId: order._id,
      versionNo: order.versionNo,
      kind: amount > 0 ? "SEND_LESS" : "SEND_TAKEN_BACK",
      item,
      send: sendFacts({
        ...send,
        ...(amount > 0 ? { quantity: quantityOf(amount) } : {}),
      }),
      byUserId: actor ?? send.byUserId,
      at: now,
    });
  }
  return readProgress(ctx, order);
}

const ring = (
  { scheduler, tenant }: Tenant,
  keptId: Id<"salesOrderKept">,
  at: number,
) =>
  scheduler!.runAt(at, internal.sales.ordersKept.remind, {
    orgId: tenant.organization._id,
    keptId,
    at,
  });

/**
 * What of a running order follows from where its boxes are: which lines wait
 * ready, who has something to do, and its part of the list. Call it at the end
 * of every change of a running order. The history says why.
 */
export async function settle(
  ctx: Tenant,
  order: Pick<Order, "_id" | "versionId" | "versionNo">,
  step: Step,
): Promise<{
  readonly row: Pick<Order, "open"> & {
    readonly onlyWaits: true | undefined;
  };
  readonly waitsFor: readonly OrderStep[];
}> {
  const lines = await askForLess(
    ctx,
    order,
    await readProgress(ctx, order),
    step,
  );
  const { now } = step;
  const rows = await readKept(ctx, order._id);
  // A change left these out, or nothing of them is left to come.
  for (const row of rows)
    if (!lines.some(({ line }) => line.no === row.line))
      await ctx.tenantDb.delete("salesOrderKept", row._id);
  let due = 0;
  for (const line of lines) {
    const row = rows.find((one) => one.line === line.line.no);
    if (!isReady(line)) {
      if (row) await ctx.tenantDb.delete("salesOrderKept", row._id);
      continue;
    }
    if (row) {
      due += Number(row.due);
      continue;
    }
    const remindAt = daysAfter(now, await remindDaysOf(ctx));
    const keptId = (await ctx.tenantDb.insert("salesOrderKept", {
      orderId: order._id,
      line: line.line.no,
      since: now,
      remindAt,
      due: false,
    })) as Id<"salesOrderKept">;
    await ring(ctx, keptId, remindAt);
  }
  const asked = lines
    .flatMap(({ parts }) => parts)
    .filter(({ state }) => state === "ASKED").length;
  const counts: Partial<Record<OrderStep, number>> = {
    CONTACT: due,
    PLAN: asked,
  };
  const open = ORDER_STEPS.flatMap((step) =>
    counts[step] ? [{ step, count: counts[step] }] : [],
  );
  return {
    row: { open, onlyWaits: onlyWaits(lines) || undefined },
    waitsFor: open.map(({ step }) => step),
  };
}

/** The order is over: nobody is told to ask for anything of it. */
export async function endKept(
  ctx: Pick<Tenant, "tenantDb">,
  orderId: Id<"salesOrders">,
) {
  for (const { _id } of await readKept(ctx, orderId))
    await ctx.tenantDb.delete("salesOrderKept", _id);
}

/** The time starts again: the customer was asked, or some of it goes. */
export async function restartTime(
  ctx: Tenant,
  row: Kept,
  remindAt: number,
  until?: string,
) {
  await ctx.tenantDb.patch("salesOrderKept", row._id, {
    remindAt,
    until,
    due: false,
  });
  await ring(ctx, row._id, remindAt);
}

/* ---------- without a person ---------- */

const ofOrg = { orgId: v.id("organizations") };

/** `orgId` comes from the change that asked for it, never from a client. */
export function tenantOf(ctx: MutationCtx, orgId: Id<"organizations">): Tenant {
  const requestId = mintRequestId();
  return {
    tenantDb: createTenantDocumentAccess(
      { orgId, requestId },
      createMutationTenantStorage(ctx, requestId),
    ),
    scheduler: ctx.scheduler,
    tenant: { organization: { _id: orgId } },
  };
}

/**
 * Something of a running order was packed, left, or was changed in the stock.
 * Writes only what changed, and nobody's open page goes stale.
 */
export async function lookAgain(
  ctx: Tenant,
  orderId: Id<"salesOrders">,
  actor?: Id<"users">,
) {
  const order = await ctx.tenantDb.get<Order>("salesOrders", orderId);
  if (order?.status !== "RUNNING") return;
  const now = Date.now();
  const { row, waitsFor } = await settle(ctx, order, { now, actor });
  const same =
    order.onlyWaits === row.onlyWaits &&
    order.open.length === row.open.length &&
    row.open.every(
      ({ step, count }, index) =>
        order.open[index]!.step === step && order.open[index]!.count === count,
    );
  if (same) return;
  await ctx.tenantDb.patch("salesOrders", orderId, row);
  await saveWaits(ctx, orderId, [...waitsFor, ...otherSteps(order)], now);
}

/** The time of one line is over, unless somebody started it again since. */
export const remind = internalMutation({
  args: { ...ofOrg, keptId: v.id("salesOrderKept"), at: v.number() },
  returns: v.null(),
  handler: async (raw, { orgId, keptId, at }) => {
    const ctx = tenantOf(raw, orgId);
    const row = await ctx.tenantDb.get<Kept>("salesOrderKept", keptId);
    if (row?.remindAt !== at || row.due) return null;
    // Two clocks may differ a little, and never by a minute.
    if (at - Date.now() > MS_PER_MINUTE) return null;
    await ctx.tenantDb.patch("salesOrderKept", keptId, { due: true });
    await lookAgain(ctx, row.orderId);
    return null;
  },
});

/* ---------- by Customer contact ---------- */

/**
 * The customer was asked and still waits: the order comes back after the same
 * days again. With `until` it stays quiet until that day. Also before the
 * reminder came. To send some is the third answer, see `ordersSends.send`.
 */
export const keep = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, line: v.number(), until: v.optional(v.string()) },
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "sendSome", name: "keep", args, fields: ["kept"] },
      async ({ order, version: _version, ...change }) => {
        const { now } = change;
        const { until } = args;
        const today = todayOf(ctx, now);
        if (
          until !== undefined &&
          (!isIsoDate(until) ||
            until <= today ||
            until > addDays(today, DELIVERY_LIMITS.daysAhead))
        )
          return refuse("FIELD_INVALID", "until");
        const row = (await readKept(ctx, order._id)).find(
          ({ line }) => line === args.line,
        );
        if (!row) return refuse("NOTHING_KEPT", "line");
        await restartTime(
          ctx,
          row,
          until === undefined
            ? daysAfter(now, await remindDaysOf(ctx))
            : businessDayStart(
                ctx.tenant.organization.settings.timezone,
                until,
              ),
          until,
        );
        const settled = await settle(ctx, order, change);
        const lines = await readProgress(ctx, order);
        const text = lines.find(({ line }) => line.no === args.line)?.line.text;
        await change.log(
          order,
          until === undefined ? "ASKED_CUSTOMER" : "KEPT_LONGER",
          defined({ item: text && shortText(text), until }),
        );
        return ok(
          await saveOrder(ctx, order, change, settled.row, {
            waitsFor: settled.waitsFor,
          }),
        );
      },
    ),
});
