/**
 * A running order is changed. The change is a new version that goes the way of
 * a new order: only what is not as agreed is asked, it is confirmed, the
 * customer agrees, and only then the jobs change with it. Until then the order
 * runs by the version before. Every function of an order works on its change
 * while there is one; here is only what starts it, ends it and looks at it.
 */
import { v } from "convex/values";

import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { ok } from "../model/result";
import { amountOf, piecesOf } from "../model/sales/orders";
import { orderContent, readTyped } from "./orders";
import {
  agreedDrafts,
  endQuestions,
  newVersion,
  questionsKept,
  readAgreed,
  setQuestionsAside,
} from "./ordersChangeRows";
import { lessThanPacked, planChange, type JobStep } from "./ordersChangeWork";
import { doneOrClosed } from "./ordersClosing";
import { judgeOrder, writeOrder } from "./ordersContent";
import {
  atWork,
  changeOrder,
  loadOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
} from "./ordersShared";
import { agreedLines } from "./ordersWork";
import { defined } from "./shared";

/**
 * Start a change with all that is on the order then, as in `orders.save`. An
 * item and a delivery that stay keep their `no`. `wantedOn` is the day it has
 * (`on`), unless they want another one, and `theirSatang` only a price they
 * wrote now.
 */
export const start = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, ...orderContent },
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "change", args, fields: ["lines", "version"] },
      async ({ order, version: _version, ...change }) => {
        const running = order;
        const agreed = await readAgreed(ctx, running);
        const typed = await readTyped(
          ctx,
          { ...order, running },
          args,
          agreedDrafts(order, agreed),
          change.now,
        );
        if (!typed.ok) return typed;
        const less = await lessThanPacked(ctx, order, typed.value);
        if (less) return less;
        const { drafts, head, said } = typed.value;
        const { terms, depositBps, discount } = agreed.sums;
        const judged = await judgeOrder(
          ctx,
          { ...order, running },
          {
            drafts,
            sums: {
              said,
              terms: {
                ...terms,
                // What was agreed for the credit limit is a condition now.
                ...(depositBps === undefined ? {} : { depositBps }),
              },
              quoted: discount && {
                discount,
                amounts: agreed.drafts.map(({ quantity }) =>
                  amountOf(quantity),
                ),
              },
            },
            asksDays: false,
            rows: await questionsKept(ctx, order._id),
          },
        );
        if (!judged.ok) return judged;

        await setQuestionsAside(ctx, order._id);
        const { versionId, versionNo } = await newVersion(
          ctx,
          order._id,
          change,
        );
        const { row, waitsFor } = await writeOrder(ctx, {
          orderId: order._id,
          versionId,
          before: null,
          judged: judged.value,
          change,
        });
        await change.log({ _id: order._id, versionNo }, "CHANGE_STARTED");
        const { lastLine, lastDelivery, ...own } = head;
        return ok(
          await saveOrder(
            ctx,
            { ...order, running },
            change,
            {
              lastLine,
              lastDelivery,
              ...own,
              ...row,
              status: "CHECK",
              versionId,
              versionNo,
              agreement: undefined,
              agreedBy: undefined,
            },
            { waitsFor },
          ),
        );
      },
    ),
});

/** The order stays as it was agreed, and nothing of the change happened. */
export const giveUp = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: orderArgs,
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "giveUp", args, fields: ["version"] },
      async ({ order, version, ...change }) => {
        await endQuestions(ctx, order._id, "BEFORE");
        await ctx.tenantDb.patch("salesOrderVersions", version._id, {
          givenUp: { byUserId: change.actor, at: change.now },
        });
        await change.log(order, "CHANGE_GIVEN_UP");
        const { running, ...rest } = order;
        const { change: _change, ...saved } = running!;
        const done = await saveOrder(
          ctx,
          { ...rest, ...saved },
          change,
          { change: undefined },
          { waitsFor: [] },
        );
        // Everything may have arrived while somebody worked on the change.
        return ok(await doneOrClosed(ctx, done, change));
      },
    ),
});

const jobSaid = v.object({
  pieces: v.number(),
  deliveryOn: v.union(v.string(), v.null()),
});

/**
 * What the change does to the jobs when it is agreed, before anybody confirms
 * it. Nothing in it is about money.
 */
export const work = queryWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesOrders" },
  args: { orderId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      /** It is not possible like this: the refusal that confirming gives. */
      refused: v.optional(
        v.object({
          code: v.string(),
          field: v.optional(v.string()),
          reason: v.optional(v.string()),
          packed: v.optional(v.number()),
        }),
      ),
      jobs: v.array(
        v.object({
          kind: v.union(
            v.literal("ADD"),
            v.literal("CHANGE"),
            v.literal("CLOSE"),
          ),
          line: v.number(),
          /** Missing for a new one. */
          jobId: v.optional(v.id("stockPackJobs")),
          number: v.string(),
          /** As it is in the stock now, and as it will be. */
          now: v.optional(jobSaid),
          will: v.optional(jobSaid),
          /**
           * Somebody changed it on the Jobs page: this is what the order had
           * told it. Send `jobId` and `rev` as `jobsSeen` to go on.
           */
          byHand: v.optional(
            v.object({
              told: jobSaid,
              /** It was cancelled, and comes back with the change. */
              cancelled: v.boolean(),
              rev: v.number(),
            }),
          ),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const saved = await loadOrder(ctx, args.orderId);
    const order = saved && atWork(saved);
    if (!order?.running?.versionId || order.versionId === undefined)
      return null;
    const plan = await planChange(
      ctx,
      order,
      await agreedLines(ctx, order.running.versionId),
      await agreedLines(ctx, order.versionId),
    );
    if (!plan.ok) return { refused: defined({ ...plan.error }), jobs: [] };
    const { steps, byHand } = plan.value;
    return {
      jobs: steps.map((step) => {
        const job = step.kind === "ADD" ? undefined : step.now.job;
        const told = byHand.find((one) => one.job._id === job?._id);
        return defined({
          kind: step.kind,
          line: step.line,
          jobId: job?._id,
          number: numberOf(step),
          now: job && {
            pieces: job.ordered,
            deliveryOn: job.deliveryOn ?? null,
          },
          will:
            step.kind === "CLOSE"
              ? undefined
              : { pieces: piecesOf(step.amount), deliveryOn: step.day },
          byHand: told && {
            told: {
              pieces: piecesOf(told.told.amount),
              deliveryOn: told.told.day,
            },
            cancelled: told.job.closedBecause === "CANCELLED",
            rev: told.job.updatedAt,
          },
        });
      }),
    };
  },
});
const numberOf = (step: JobStep) =>
  step.kind === "ADD" ? step.planned.fields.number : step.now.job.number;
