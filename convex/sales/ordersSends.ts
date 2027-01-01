/**
 * Some of what waits goes on a day the customer says later. The rest stays,
 * and no new version of the order is made. Boxes that are here go at once.
 * When some are not made yet, the Planner says if the day is possible
 * (`SEND`), and only then the jobs change.
 */
import { v } from "convex/values";

import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import { daysAfter, DELIVERY_LIMITS } from "../model/sales/deliveries";
import {
  amountOf,
  piecesOf,
  quantityOf,
  type Answer,
} from "../model/sales/orders";
import { readOnceWriter } from "../stock";
import { defined, refuse, todayOf } from "./common";
import { quantityOk, shortText, type QuestionRow } from "./ordersContent";
import {
  restartTime,
  askedOf,
  endSend,
  readKept,
  remindDaysOf,
  sendFacts,
  sendKey,
  settle,
} from "./ordersKept";
import { placeReader } from "./ordersPlaces";
import { readProgress, readSends, type Send } from "./ordersProgress";
import {
  planSend,
  carryOut,
  planFromStock,
  makeLess,
  planBack,
  giveBack,
} from "./ordersSendPlan";
import {
  ofStock,
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  tooFew,
  type Order,
  type OrderChange,
  type OrderDone,
  type OrderRefusal,
} from "./ordersShared";
import { sendStock } from "./ordersWork";
import { quantityFields } from "./validators";

/** A day somebody can still send on. A later one is a typing mistake. */
const dayIsOk = (on: string | undefined, today: string): on is string =>
  on !== undefined &&
  isIsoDate(on) &&
  on >= today &&
  on <= addDays(today, DELIVERY_LIMITS.daysAhead);

/* ---------- the steps ---------- */

/** When the reminder was due, a delivery is an answer to it. */
async function answered(
  ctx: TenantFunctionContext,
  order: Order,
  line: number,
  now: number,
) {
  const row = (await readKept(ctx, order._id)).find((one) => one.line === line);
  if (row?.due)
    await restartTime(ctx, row, daysAfter(now, await remindDaysOf(ctx)));
}

/** Saves a running order after its deliveries changed. */
async function saveSettled(
  ctx: TenantFunctionContext,
  order: Order,
  change: Pick<OrderChange, "now" | "actor">,
  patch: { readonly lastSend?: number } = {},
  counts: "revision" | "answers" = "revision",
): Promise<OrderDone> {
  const { row, waitsFor } = await settle(ctx, order, change);
  return saveOrder(
    ctx,
    order,
    change,
    { ...row, ...patch },
    {
      counts,
      waitsFor,
    },
  );
}

/** Some of what waits, on a day. What is left waits as before. */
export const send = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: {
    ...orderArgs,
    line: v.number(),
    quantity: v.object(quantityFields),
    on: v.string(),
    place: v.optional(v.string()),
    siteId: v.optional(v.id("customerSites")),
    /** All of it comes from free stock, not from what is made for them. */
    fromStock: v.optional(v.boolean()),
  },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "sendSome", name: "send", args, fields: ["sends"] },
      async ({ order, version: _version, ...change }) => {
        const { now, actor, rights, log } = change;
        const { quantity, on } = args;
        if (!quantityOk(quantity)) return refuse("FIELD_INVALID", "quantity");
        if (!dayIsOk(on, todayOf(ctx, now)))
          return refuse("FIELD_INVALID", "on");
        const place = await placeReader(ctx, order.customerId)(args);
        if (typeof place === "string") return refuse("FIELD_INVALID", place);
        const progress = (await readProgress(ctx, order)).find(
          ({ line }) => line.no === args.line,
        );
        if (progress?.line.kind !== "PRODUCT")
          return refuse("FIELD_INVALID", "line");
        const amount = amountOf(quantity);
        if (amount > progress.waits)
          return tooFew("MORE_THAN_WAITS", "quantity", {
            wanted: piecesOf(amount),
            left: piecesOf(progress.waits),
          });
        const no = (order.lastSend ?? 0) + 1;
        if (no > DELIVERY_LIMITS.sends) return refuse("TOO_MANY_DELIVERIES");

        const stock = args.fromStock
          ? await planFromStock(ctx, progress, amount, on, place.siteId)
          : null;
        if (stock && !stock.ok) return stock;
        const plan = stock
          ? null
          : await planSend(ctx, order, progress, amount, on);
        if (plan && !plan.ok) return plan;
        // Everything is checked; from here on it is only written.
        const asks = plan !== null && !plan.value.ready && !rights.has("PLAN");
        const row = defined({
          no,
          line: args.line,
          quantity,
          wantedOn: on,
          on,
          ...place,
          state: asks ? ("ASKED" as const) : ("GOES" as const),
        });
        await ctx.tenantDb.insert("salesOrderSends", {
          orderId: order._id,
          ...row,
          byUserId: actor,
          at: now,
        });
        let jobs: string[] = [];
        let pieces: number | undefined;
        if (asks)
          await ctx.tenantDb.insert("salesOrderQuestions", {
            orderId: order._id,
            key: sendKey(no),
            kind: "SEND",
            line: args.line,
            basis: sendKey(no),
            send: sendFacts(row),
            state: "ASKED",
            asked: { byUserId: actor, at: now },
            revision: 1,
            updatedByUserId: actor,
          });
        else if (stock) {
          for (const less of stock.value.less) await makeLess(ctx, less);
          pieces = await sendStock(ctx, order, now, {
            ...stock.value.shipment,
            send: no,
          });
        } else jobs = await carryOut(ctx, order, now, row, plan!.value);
        await answered(ctx, order, args.line, now);
        await log(order, "SENDS", {
          item: shortText(progress.line.text),
          send: sendFacts(row),
          step: asks ? "PLAN" : undefined,
          jobs: jobs.length > 0 ? jobs : undefined,
          pieces,
        });
        return ok(await saveSettled(ctx, order, change, { lastSend: no }));
      },
    ),
});

/**
 * The Planner says yes, or another day. Called by `ordersQuestions.answer`,
 * which checked that the question is there and is theirs to answer.
 */
export async function answerSend(
  ctx: TenantFunctionContext,
  { order, ...change }: OrderChange & { readonly order: Order },
  question: QuestionRow,
  given: Answer,
): Promise<Result<OrderDone, OrderRefusal>> {
  const { now } = change;
  const asked = (await readSends(ctx, order._id)).find(
    ({ no }) => no === question.send?.no,
  );
  if (asked?.state !== "ASKED") return refuse("QUESTION_IS_GONE");
  const on = given.choice === "OTHER" ? given.on : asked.on;
  if (!dayIsOk(on, todayOf(ctx, now)))
    return given.choice === "OTHER"
      ? refuse("FIELD_INVALID", "on")
      : ofStock("DATE_IN_THE_PAST", "on");
  const progress = (await readProgress(ctx, order)).find(
    ({ line }) => line.no === asked.line,
  );
  if (!progress) throw new Error("A delivery of an order has no line");
  // A truck may have taken some of it a moment ago, and `settle` comes after.
  const { amount } = askedOf(progress).find(
    ({ send }) => send.no === asked.no,
  )!;
  if (amount <= 0) return refuse("QUESTION_IS_GONE");
  const quantity = quantityOf(amount);
  const plan = await planSend(ctx, order, progress, amount, on);
  if (!plan.ok) return plan;
  await ctx.tenantDb.patch("salesOrderSends", asked._id, {
    quantity,
    on,
    state: "GOES",
  });
  await ctx.tenantDb.delete("salesOrderQuestions", question._id);
  const jobs = await carryOut(ctx, order, now, { ...asked, on }, plan.value);
  await change.log(order, "ANSWERED", {
    question: "SEND",
    item: shortText(progress.line.text),
    send: { ...question.send!, quantity },
    answer:
      given.choice === "OTHER" ? { choice: "OTHER", on } : { choice: "TAKE" },
    jobs: jobs.length > 0 ? jobs : undefined,
  });
  return ok(await saveSettled(ctx, order, change, {}, "answers"));
}

/* ---------- taking one back ---------- */

/** It waits again, as long as nothing of it left or is on a truck. */
export const takeBack = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  /** `send`: the number of the delivery, as `ordersFollow.get` gives it. */
  args: { ...orderArgs, send: v.number() },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "sendSome", name: "takeBack", args, fields: ["sends"] },
      async ({ order, version: _version, ...change }) => {
        const { now, log } = change;
        const progress = await readProgress(ctx, order);
        const line = progress.find(({ parts }) =>
          parts.some(({ kind, no }) => kind === "SEND" && no === args.send),
        );
        const part = line?.parts.find(
          ({ kind, no }) => kind === "SEND" && no === args.send,
        );
        if (!line || !part) return refuse("NOT_FOUND", "send");
        const row = part.of as Send;
        if (row.state === "GOES") {
          const back = await planBack(ctx, order, line, part);
          if (!back.ok) return back;
          await giveBack(ctx, order, now, line, part, back.value);
        }
        await endSend(ctx, row, 0);
        await log(order, "SEND_TAKEN_BACK", {
          item: shortText(line.line.text),
          send: sendFacts(row),
        });
        return ok(await saveSettled(ctx, order, change));
      },
    ),
});
