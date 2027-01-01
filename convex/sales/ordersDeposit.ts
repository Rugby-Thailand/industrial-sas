/**
 * The deposit of an order that was agreed on. Customer contact writes down
 * what came, and with all of it the jobs are made. No invoice, no receipt and
 * no bank: this is only the note that it came. With less than agreed the work
 * starts after a yes of the Price approver, or without one as long as nothing
 * came and it was not the way past the credit limit (`depositOf`).
 */
import { v } from "convex/values";

import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { ok } from "../model/result";
import { ORDER_LIMITS as LIMITS } from "../model/sales/orders";
import { readOnceWriter } from "../stock";
import { defined, refuse, todayOf, wholeNumber, words } from "./common";
import { begin } from "./ordersConfirm";
import { readMoney } from "./ordersContent";
import {
  depositOpen,
  MAX_DEPOSITS,
  readDeposit,
  type DepositRow,
} from "./ordersDepositRows";
import {
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  type Order,
  type OrderChange,
  type OrderVersion,
} from "./ordersShared";
import { depositFields } from "./ordersValidators";

/** A day before this is a typing mistake, such as a Buddhist year. */
const DAYS_BACK = 366;

type Step = OrderChange & {
  readonly order: Order;
  readonly version: OrderVersion;
};
const depositAt = async (
  ctx: TenantFunctionContext,
  { order, version }: Step,
) => {
  // A change that does not wait for one yet has none of its own.
  const versionId =
    (order.status !== "DEPOSIT" && order.running?.versionId) || version._id;
  const { sums } = await readMoney(ctx, versionId);
  return {
    total: sums.money.totalSatang,
    deposit: await readDeposit(ctx, order._id, sums),
  };
};

/** Save who has something to do now, or start: all of it came. */
async function saveOrBegin(ctx: TenantFunctionContext, step: Step) {
  const { order } = step;
  if (order.status !== "DEPOSIT")
    return ok(await saveOrder(ctx, order, step, {}));
  const { deposit } = await depositAt(ctx, step);
  if (deposit.complete) {
    // Refused when a job is not possible now. The money came all the same, so
    // that is saved, and `startAnyway` says why it does not start.
    const begun = await begin(ctx, step);
    if (begun.ok) return begun;
  }
  const open = depositOpen(deposit);
  return ok(
    await saveOrder(
      ctx,
      order,
      step,
      { open },
      { waitsFor: open.map((one) => one.step) },
    ),
  );
}

/** Some or all of the deposit came. Also the rest, when the work runs. */
export const came = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, ...depositFields },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "deposit", args, fields: ["deposit"] },
      async (step) => {
        const { now, actor, order } = step;
        const { total, deposit } = await depositAt(ctx, step);
        if (deposit.dueSatang === 0) return refuse("STEP_IS_OVER");
        const { amountSatang, on, way } = args;
        // More than the whole order is a typing mistake.
        if (!wholeNumber(amountSatang, 1, total - deposit.cameSatang))
          return refuse("FIELD_INVALID", "amountSatang");
        const today = todayOf(ctx, now);
        if (!isIsoDate(on) || on > today || on < addDays(today, -DAYS_BACK))
          return refuse("FIELD_INVALID", "on");
        const note = words(args.note, LIMITS.text);
        if (note === null) return refuse("FIELD_INVALID", "note");
        if (deposit.rows.length >= MAX_DEPOSITS)
          return refuse("TOO_MANY_DEPOSITS");
        const fields = defined({ amountSatang, on, way, note });
        await ctx.tenantDb.insert("salesOrderDeposits", {
          orderId: order._id,
          ...fields,
          byUserId: actor,
          at: now,
        });
        await step.log(order, "DEPOSIT_CAME", { deposit: fields });
        return saveOrBegin(ctx, step);
      },
    ),
});

/**
 * It was written down by mistake. Jobs that were made stay: what is missing
 * then is for the people to settle with the customer.
 */
export const takeBack = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, depositId: v.id("salesOrderDeposits") },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "deposit", args, fields: ["deposit"] },
      async (step) => {
        const { now, actor, order } = step;
        const row = await ctx.tenantDb.get<DepositRow>(
          "salesOrderDeposits",
          args.depositId,
        );
        if (row === null || row.orderId !== order._id)
          return refuse("NOT_FOUND", "depositId");
        if (row.takenBack) return refuse("STEP_IS_OVER");
        await ctx.tenantDb.patch("salesOrderDeposits", row._id, {
          takenBack: { byUserId: actor, at: now },
        });
        const { amountSatang, on, way, note } = row;
        await step.log(order, "DEPOSIT_TAKEN_BACK", {
          deposit: defined({ amountSatang, on, way, note }),
        });
        return saveOrBegin(ctx, step);
      },
    ),
});

/** May it start with less, or before it came? For the Price approver. */
export const askLess = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, reason: v.optional(v.string()) },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "askLess", args, fields: ["deposit"] },
      async (step) => {
        const { now, actor, order } = step;
        const { deposit } = await depositAt(ctx, step);
        if (!deposit.needsYes || (deposit.ask && !deposit.ask.answer))
          return refuse("STEP_IS_OVER");
        const reason = words(args.reason, LIMITS.text);
        if (reason === null) return refuse("FIELD_INVALID", "reason");
        const { dueSatang, cameSatang } = deposit;
        await ctx.tenantDb.insert(
          "salesOrderDepositAsks",
          defined({
            orderId: order._id,
            versionId: step.version._id,
            dueSatang,
            cameSatang,
            reason,
            byUserId: actor,
            at: now,
          }),
        );
        await step.log(order, "LESS_DEPOSIT_ASKED", {
          step: "APPROVE",
          text: reason,
        });
        return saveOrBegin(ctx, step);
      },
    ),
});

/** Yes or no to that. Customer contact starts the work after a yes. */
export const answerLess = mutationWithOrg({
  permissionCode: CODE.quotations.approvePrice,
  target: onOrder,
  args: { ...orderArgs, yes: v.boolean(), words: v.optional(v.string()) },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "answerLess", args, fields: ["deposit"] },
      async (step) => {
        const { now, actor, order } = step;
        const { ask } = (await depositAt(ctx, step)).deposit;
        if (!ask || ask.answer) return refuse("STEP_IS_OVER");
        const said = words(args.words, LIMITS.text);
        if (said === null) return refuse("FIELD_INVALID", "words");
        await ctx.tenantDb.patch("salesOrderDepositAsks", ask._id, {
          answer: defined({
            yes: args.yes,
            words: said,
            byUserId: actor,
            at: now,
          }),
        });
        await step.log(
          order,
          args.yes ? "LESS_DEPOSIT_ALLOWED" : "LESS_DEPOSIT_REFUSED",
          { text: said },
        );
        return saveOrBegin(ctx, step);
      },
    ),
});
