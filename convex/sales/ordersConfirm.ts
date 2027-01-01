/** Customer contact confirms, the customer agrees, and the work starts. */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { partsOf } from "../model/sales/deliveries";
import {
  amountOf,
  differsOf,
  ORDER_LIMITS as LIMITS,
  questionsBehind,
} from "../model/sales/orders";
import { CREDIT_KEY } from "../model/sales/orderSums";
import {
  judgedDiffers,
  judgeOrder,
  readMoney,
  readOrderContent,
  writeOrder,
  type OrderDraft,
} from "./ordersContent";
import {
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  saveOrder,
  type Order,
  type OrderChange,
  type OrderDone,
  type OrderVersion,
} from "./ordersShared";
import { depositOpen, readDeposit } from "./ordersDepositRows";
import { endQuestions, readAgreed } from "./ordersChangeRows";
import { planStart, type Seen } from "./ordersChangeWork";
import { doneOrClosed } from "./ordersClosing";
import { settle } from "./ordersKept";
import { paysBefore } from "./ordersPays";
import { itemOf, sameItem } from "./ordersPrices";
import { pays } from "./ordersValidators";
import { agreedLines, type AgreedLine } from "./ordersWork";
import { nameOnPaper, paperParties } from "./paper";
import { refuse, todayOf, words } from "./shared";
import { sentWay } from "./validators";

/**
 * What the person saw that is not as the order has it.
 */
const seen = {
  /**
   * There was more in stock when somebody chose it. Without this the start is
   * refused with `STOCK_IS_LESS`; with it, what is missing is made new.
   */
  makeMissing: v.optional(v.boolean()),
  /**
   * For a change: jobs that somebody changed on the Jobs page, and shipments
   * on the storage map, each with the `rev` the person saw
   * (`ordersChange.work`). Without them such a change is refused with
   * `JOB_CHANGED_BY_HAND`.
   */
  jobsSeen: v.optional(
    v.array(v.object({ jobId: v.id("stockPackJobs"), rev: v.number() })),
  ),
  shipmentsSeen: v.optional(
    v.array(v.object({ shipmentId: v.id("stockShipments"), rev: v.number() })),
  ),
};

/**
 * Only when no question is open. The version never changes after this. When
 * we kept something the customer wrote otherwise, the order waits for their
 * yes, and then for a deposit when one was agreed; else the work starts.
 */
export const confirm = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: {
    ...orderArgs,
    /** The `answers` the person was looking at: they confirm those too. */
    expectedAnswers: v.number(),
    way: sentWay,
    /** Only for an order that goes in more than one part. */
    pays: v.optional(pays),
    ...seen,
  },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "confirm", args, fields: ["status", "version"] },
      async ({ order, version, ...change }) => {
        if (order.answers !== args.expectedAnswers)
          return refuse("VERSION_CONFLICT", "answers");
        const before = await readOrderContent(ctx, version._id);
        if (before.lines.length === 0) return refuse("LINE_MISSING");
        if (await isMoreForArchived(ctx, order, before.drafts))
          return refuse("CUSTOMER_ARCHIVED");
        const judged = await judgeOrder(ctx, order, {
          drafts: before.drafts,
          sums: before.sums,
          asksDays: order.asksDays,
        });
        if (!judged.ok) return judged;
        const { compared, drafts } = judged.value;
        const write = () =>
          writeOrder(ctx, {
            orderId: order._id,
            versionId: version._id,
            before,
            judged: judged.value,
            change,
          });
        if (compared.open.length > 0) {
          // A product may have changed since. Its question has to be on the
          // page, so it is saved although nothing is confirmed.
          const { row, waitsFor } = await write();
          await saveOrder(ctx, order, change, row, {
            counts: "answers",
            waitsFor,
          });
          return refuse("QUESTIONS_OPEN");
        }
        // Checked now, so that a yes of the customer is not refused later.
        const work = await planStart(
          ctx,
          order,
          drafts.map((draft): AgreedLine => {
            const make = compared.makes.get(draft.no) ?? undefined;
            return {
              no: draft.no,
              quantity: draft.quantity,
              make: make as AgreedLine["make"],
              productId: draft.productId,
              whenNeeded: draft.whenNeeded,
              deliveries: draft.deliveries.map(
                ({ no, quantity, siteId, fromStock }) => ({
                  no,
                  quantity,
                  on: compared.days.get(no),
                  siteId,
                  fromStock,
                }),
              ),
            };
          }),
          change.now,
          args,
        );
        if (!work.ok) return work;
        const parts = partsOf(
          drafts.map(({ kind, quantity, deliveries }) => ({
            kind,
            amount: amountOf(quantity),
            deliveries: deliveries.map((one) => ({
              amount: amountOf(one.quantity),
              on: compared.days.get(one.no),
            })),
          })),
        );
        const paying =
          parts > 1
            ? (args.pays ?? order.pays ?? (await paysBefore(ctx, order)))
            : undefined;

        const { row } = await write();
        const [parties, sentBy] = await Promise.all([
          paperParties(ctx, order.customerId),
          nameOnPaper(ctx, change.actor),
        ]);
        await ctx.tenantDb.patch("salesOrderVersions", version._id, {
          confirmed: { way: args.way, byUserId: change.actor, at: change.now },
          paper: {
            ...parties,
            files: [],
            date: todayOf(ctx, change.now),
            ...(sentBy ? { sentBy } : {}),
          },
          pays: paying,
        });
        await change.log(order, "CONFIRMED", { way: args.way });
        const { prices, days } = judgedDiffers(judged.value);
        const waits = prices.length + days.length > 0;
        const { mayBegin } = await depositNow(ctx, order, {
          money: judged.value.money,
          depositBps: compared.depositBps,
        });
        const starts = !waits && mayBegin;
        const settled = starts
          ? await start(ctx, order, work.value, change)
          : null;
        const done = await saveOrder(
          ctx,
          order,
          change,
          {
            ...row,
            status: starts ? "RUNNING" : waits ? "SENT" : "DEPOSIT",
            agreement: waits ? "WAITING" : "NOT_NEEDED",
            agreedBy: undefined,
            contactUserId: change.actor,
            pays: paying,
            ...settled?.row,
          },
          { waitsFor: settled?.waitsFor ?? [] },
        );
        return ok(starts ? await endIfDone(ctx, order, done, change) : done);
      },
    ),
});

/** An archived customer gets nothing more, but a change may make it less. */
async function isMoreForArchived(
  ctx: TenantFunctionContext,
  { customerId, running }: Order,
  drafts: readonly OrderDraft[],
) {
  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    customerId,
  );
  if (customer?.status === "ACTIVE") return false;
  const agreed = running ? (await readAgreed(ctx, running)).lines : [];
  return drafts.some((draft) => {
    const was = agreed.find(({ no }) => no === draft.no);
    return (
      !was ||
      !sameItem(itemOf(was), draft) ||
      amountOf(draft.quantity) > amountOf(was.quantity)
    );
  });
}

type Work = Extract<
  Awaited<ReturnType<typeof planStart>>,
  { readonly ok: true }
>["value"];
/** The jobs are made, or changed: then the order runs by this version. */
async function start(
  ctx: TenantFunctionContext,
  order: Order,
  work: Work,
  change: OrderChange,
) {
  if (order.running) {
    await endQuestions(ctx, order._id, "CHANGE");
    await change.log(order, "CHANGE_APPLIED");
  }
  await work(change);
  return settle(ctx, ctx.tenant.organization._id, order, change.now);
}

/** With the smaller numbers of a change all of it may have left already. */
const endIfDone = async (
  ctx: TenantFunctionContext,
  order: Order,
  done: OrderDone,
  change: OrderChange,
) => (order.running ? doneOrClosed(ctx, done, change) : done);

/**
 * The deposit of an order, and whether the work can begin without a word. A
 * change waits for one only when it was the way past the credit limit: what
 * was agreed before was for the start of the work.
 */
const depositNow = async (
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "running">,
  sums: Parameters<typeof readDeposit>[2],
) => {
  const deposit = await readDeposit(ctx, order._id, sums);
  return {
    deposit,
    mayBegin:
      deposit.complete ||
      (order.running !== undefined && sums.depositBps === undefined),
  };
};

/** Start what was confirmed before. */
export async function begin(
  ctx: TenantFunctionContext,
  {
    order,
    version,
    ...change
  }: OrderChange & {
    readonly order: Order;
    readonly version: OrderVersion;
  },
  /** Left out when nothing has to be said: the deposit came. */
  why?: "AGREED" | "STARTED_BEFORE_AGREED" | "STARTED_BEFORE_DEPOSIT",
  patch: Pick<Partial<Order>, "agreement"> & {
    readonly agreedBy?: string | undefined;
  } = {},
  has: Seen = {},
) {
  const lines = await agreedLines(ctx, version._id);
  const work = await planStart(ctx, order, lines, change.now, has);
  if (!work.ok) return work;
  if (why) await change.log(order, why, { text: patch.agreedBy });
  const { row, waitsFor } = await start(ctx, order, work.value, change);
  const done = await saveOrder(
    ctx,
    order,
    change,
    { ...patch, ...row, status: "RUNNING" },
    { waitsFor },
  );
  return ok(await endIfDone(ctx, order, done, change));
}

/** They agreed, or we go on without it: the deposit comes next, if any. */
async function goOn(
  ctx: TenantFunctionContext,
  change: Parameters<typeof begin>[1],
  why: "AGREED" | "STARTED_BEFORE_AGREED",
  patch: NonNullable<Parameters<typeof begin>[3]>,
  has: Seen,
) {
  const { order, version } = change;
  const { sums } = await readMoney(ctx, version._id);
  const { deposit, mayBegin } = await depositNow(ctx, order, sums);
  if (mayBegin) return begin(ctx, change, why, patch, has);
  await change.log(order, why, { text: patch.agreedBy });
  const open = depositOpen(deposit);
  return ok(
    await saveOrder(
      ctx,
      order,
      change,
      { ...patch, status: "DEPOSIT", open },
      { waitsFor: open.map(({ step }) => step) },
    ),
  );
}

const customerSaid = {
  ...orderArgs,
  /** The version they answered. */
  versionNo: v.number(),
  /** Who at the customer said it. */
  name: v.optional(v.string()),
};

/** They agreed. Also written down later, when the work started before it. */
export const agree = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...customerSaid, ...seen },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(ctx, { action: "agree", args }, async (change) => {
      const { order, log } = change;
      if (args.versionNo !== order.versionNo)
        return refuse("VERSION_CONFLICT", "versionNo");
      const name = words(args.name, LIMITS.short);
      if (name === null) return refuse("FIELD_INVALID", "name");
      const agreed = { agreement: "AGREED" as const, agreedBy: name };
      if (order.status !== "SENT") {
        await log(order, "AGREED", { text: name });
        return ok(await saveOrder(ctx, order, change, agreed));
      }
      return goOn(ctx, change, "AGREED", agreed, args);
    }),
});

/**
 * Start before they agreed, or before the deposit came. The history keeps who
 * did. With both missing it is said twice, once for each.
 */
export const startAnyway = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, ...seen },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(ctx, { action: "startAnyway", args }, async (change) => {
      const { order, version } = change;
      if (order.status === "SENT")
        return goOn(
          ctx,
          change,
          "STARTED_BEFORE_AGREED",
          { agreement: "STARTED_ANYWAY" },
          args,
        );
      const { sums } = await readMoney(ctx, version._id);
      const { complete, mayStart } = await readDeposit(ctx, order._id, sums);
      if (!mayStart) return refuse("DEPOSIT_NEEDS_YES");
      return begin(
        ctx,
        change,
        complete ? undefined : "STARTED_BEFORE_DEPOSIT",
        {},
        args,
      );
    }),
});

/**
 * They said no. What we kept is asked again, on a new version: the one they
 * have stays as it was sent. A no to the deposit asks about the credit limit
 * again when that was the reason for it.
 */
export const refuseOrder = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...customerSaid, message: v.optional(v.string()) },
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "refuse", args, fields: ["status", "version"] },
      async ({ order, version, ...change }) => {
        if (args.versionNo !== order.versionNo)
          return refuse("VERSION_CONFLICT", "versionNo");
        const name = words(args.name, LIMITS.short);
        if (name === null) return refuse("FIELD_INVALID", "name");
        const message = words(args.message, LIMITS.text);
        if (message === null) return refuse("FIELD_INVALID", "message");
        const sent = await readOrderContent(ctx, version._id);
        const behind = questionsBehind(
          differsOf(
            sent.drafts.map((draft) => ({
              ...draft,
              amount: amountOf(draft.quantity),
              price: sent.prices.find(({ line }) => line === draft.no)?.price,
              deliveries: sent.deliveries.filter(
                ({ line }) => line === draft.no,
              ),
            })),
          ),
        );
        const judged = await judgeOrder(ctx, order, {
          drafts: sent.drafts,
          sums: sent.sums,
          asksDays: order.asksDays,
          given: new Map(
            [
              ...behind,
              ...(order.status === "DEPOSIT" ? [CREDIT_KEY] : []),
            ].map((key) => [key, null]),
          ),
        });
        if (!judged.ok) return judged;
        const no = version.no + 1;
        const versionId = (await ctx.tenantDb.insert("salesOrderVersions", {
          orderId: order._id,
          no,
          createdAt: change.now,
        })) as Id<"salesOrderVersions">;
        const { row, waitsFor } = await writeOrder(ctx, {
          orderId: order._id,
          versionId,
          before: null,
          judged: judged.value,
          change,
        });
        await change.log(order, "REFUSED", {
          text: [name, message].filter(Boolean).join("\n") || undefined,
        });
        await change.log({ _id: order._id, versionNo: no }, "NEW_VERSION");
        return ok(
          await saveOrder(
            ctx,
            order,
            change,
            {
              ...row,
              status: "CHECK",
              versionId,
              versionNo: no,
              agreement: undefined,
              agreedBy: undefined,
            },
            { waitsFor },
          ),
        );
      },
    ),
});
