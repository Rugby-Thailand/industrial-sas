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
import { isIsoDate } from "../model/hr/calendar";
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
  stepsOf,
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
        const less = await lessThanPacked(ctx, order, agreed, typed.value);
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
            by: change.actor,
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
        const { running, change: _given, ...rest } = order;
        const { change: _change, ...saved } = running!;
        const done = await saveOrder(
          ctx,
          { ...rest, ...saved },
          change,
          { change: undefined },
          { waitsFor: stepsOf(running!) },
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
const stockSaid = v.object({ pieces: v.number(), on: v.string() });

/**
 * The steps as the jobs will be. When most boxes of a job go to another day,
 * the job itself gets that day, and the new one has what stays.
 */
const withSplits = (steps: readonly JobStep[]): JobStep[] =>
  steps.map((step) => {
    if (step.kind !== "SPLIT" && step.kind !== "CHANGE") return step;
    const ofJob = steps.filter(
      (one) => one.kind !== "ADD" && one.now === step.now,
    );
    const split = ofJob.find((one) => one.kind === "SPLIT");
    const changed = ofJob.find((one) => one.kind === "CHANGE");
    if (!split || !changed || (split.part === "goes") === split.split.newGoes)
      return step;
    const { amount, day } = step === split ? changed : split;
    return { ...step, amount, day };
  });

/**
 * What the change does to the jobs and to what is booked in stock when it is
 * agreed, before anybody confirms it. Nothing in it is about money. `today`:
 * the reader's day.
 */
export const work = queryWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesOrders" },
  args: {
    orderId: v.string(),
    today: v.string(),
    makeMissing: v.optional(v.boolean()),
  },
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
          numbers: v.optional(
            v.object({ wanted: v.number(), left: v.number() }),
          ),
          item: v.optional(v.string()),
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
          /** A new one that gets boxes this job has packed already. */
          from: v.optional(v.string()),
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
              /** It makes another product than the order has. */
              otherProduct: v.optional(v.literal(true)),
              rev: v.number(),
            }),
          ),
        }),
      ),
      /** Boxes from stock. */
      stock: v.array(
        v.object({
          line: v.number(),
          /** Missing: they are kept until the customer needs them. */
          delivery: v.optional(v.number()),
          /** Missing for what is booked new. */
          shipmentId: v.optional(v.id("stockShipments")),
          number: v.optional(v.string()),
          now: v.optional(stockSaid),
          /** Missing: they are free for others. */
          will: v.optional(
            v.object({ pieces: v.number(), on: v.union(v.string(), v.null()) }),
          ),
          /**
           * Somebody changed it on the storage map. Send `shipmentId` and
           * `rev` as `shipmentsSeen` to go on.
           */
          byHand: v.optional(
            v.object({
              told: stockSaid,
              cancelled: v.boolean(),
              rev: v.number(),
            }),
          ),
        }),
      ),
    }),
  ),
  handler: async (ctx, { orderId, today, makeMissing }) => {
    const saved = await loadOrder(ctx, orderId);
    const order = saved && atWork(saved);
    if (
      !order?.running?.versionId ||
      order.versionId === undefined ||
      !isIsoDate(today)
    )
      return null;
    const plan = await planChange(
      ctx,
      order,
      await agreedLines(ctx, order.running.versionId),
      await agreedLines(ctx, order.versionId),
      { makeMissing, today },
    );
    if (!plan.ok)
      return { refused: defined({ ...plan.error }), jobs: [], stock: [] };
    const { steps, byHand, stock, keeps } = plan.value;
    return {
      jobs: withSplits(steps).map((step) => {
        const told = byHand.find(
          (one) =>
            (step.kind === "CHANGE" || step.kind === "CLOSE") &&
            one.job._id === step.now.job._id,
        );
        const will = { pieces: piecesOf(step.amount), deliveryOn: step.day };
        if (step.kind === "ADD" || step.kind === "SPLIT")
          return defined({
            kind: "ADD" as const,
            line: step.line,
            number:
              step.kind === "ADD"
                ? step.planned.fields.number
                : step.split.fields.number,
            from:
              step.kind === "SPLIT" && step.split.moves.length > 0
                ? step.now.job.number
                : undefined,
            will,
          });
        const { job } = step.now;
        return defined({
          kind: step.kind,
          line: step.line,
          jobId: job._id,
          number: job.number,
          now: { pieces: job.ordered, deliveryOn: job.deliveryOn ?? null },
          will: step.kind === "CLOSE" ? undefined : will,
          byHand: told && {
            told: {
              pieces: piecesOf(told.told.amount),
              deliveryOn: told.told.day,
            },
            cancelled: job.closedBecause === "CANCELLED",
            ...(told.otherProduct && { otherProduct: true as const }),
            rev: job.updatedAt,
          },
        });
      }),
      stock: [
        ...stock.steps.map(({ line, delivery, now, pieces, on }) => {
          const { shipment, here, fixed } = now;
          const told = stock.byHand.find(
            (one) => one.shipment._id === shipment._id,
          );
          return defined({
            ...{ line, delivery, shipmentId: shipment._id },
            number: shipment.number,
            now: { pieces: piecesOf(here + fixed), on: shipment.leavesOn },
            will: pieces > 0 ? { pieces, on } : undefined,
            byHand: told && {
              told: told.told,
              cancelled: shipment.status === "CANCELLED",
              rev: shipment.updatedAt,
            },
          });
        }),
        ...stock.takes.map(({ line, delivery, on, taken }) =>
          defined({ line, delivery, will: { pieces: taken.pieces, on } }),
        ),
        ...keeps.map(({ line, pieces }) => ({
          line,
          will: { pieces, on: null },
        })),
      ],
    };
  },
});
