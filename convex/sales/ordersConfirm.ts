/** Customer contact confirms, the customer agrees, and the work starts. */
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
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
import {
  judgedDiffers,
  judgeOrder,
  readGoods,
  readOrderContent,
  writeOrder,
} from "./ordersContent";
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
import { settle } from "./ordersKept";
import { paysBefore } from "./ordersPays";
import { pays } from "./ordersValidators";
import {
  planWork,
  startWork,
  type AgreedLine,
  type PlannedWork,
} from "./ordersWork";
import { nameOnPaper, paperParties } from "./paper";
import { refuse, todayOf, words } from "./shared";
import { sentWay } from "./validators";

/**
 * There was more in stock when somebody chose it. Without this the start is
 * refused with `STOCK_IS_LESS`; with it, what is missing is made new.
 */
const makeMissing = v.optional(v.boolean());

/**
 * Only when no question is open. The version never changes after this. When
 * we kept something the customer wrote otherwise, the order waits for their
 * yes; else the work starts at once.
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
    makeMissing,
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
        const work = await planWork(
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
        const settled = waits
          ? null
          : await start(ctx, order, work.value, change);
        return ok(
          await saveOrder(
            ctx,
            order,
            change,
            {
              ...row,
              status: waits ? "SENT" : "RUNNING",
              agreement: waits ? "WAITING" : "NOT_NEEDED",
              agreedBy: undefined,
              contactUserId: change.actor,
              pays: paying,
              ...settled?.row,
            },
            { waitsFor: settled?.waitsFor ?? [] },
          ),
        );
      },
    ),
});

/** What was confirmed, as it is kept. */
async function agreedLines(
  ctx: TenantFunctionContext,
  version: OrderVersion,
): Promise<AgreedLine[]> {
  const { lines, deliveries } = await readGoods(ctx, version._id);
  return lines.map(({ no, quantity, make, productId, whenNeeded }) => ({
    no,
    quantity,
    make,
    productId,
    whenNeeded,
    deliveries: deliveries.filter(({ line }) => line === no),
  }));
}

/** The jobs and the boxes from stock, and who has something to do then. */
async function start(
  ctx: TenantFunctionContext,
  order: Order,
  work: PlannedWork,
  change: OrderChange,
) {
  await startWork(ctx, order, work, change);
  return settle(ctx, ctx.tenant.organization._id, order, change.now);
}

/** Start what was confirmed before. */
async function begin(
  ctx: TenantFunctionContext,
  {
    order,
    version,
    ...change
  }: OrderChange & {
    readonly order: Order;
    readonly version: OrderVersion;
  },
  why: "AGREED" | "STARTED_BEFORE_AGREED",
  patch: Pick<Order, "agreement"> & { readonly agreedBy?: string | undefined },
  missing: { readonly makeMissing?: boolean | undefined },
) {
  const lines = await agreedLines(ctx, version);
  const work = await planWork(ctx, order, lines, missing);
  if (!work.ok) return work;
  await change.log(order, why, { text: patch.agreedBy });
  const { row, waitsFor } = await start(ctx, order, work.value, change);
  return ok(
    await saveOrder(
      ctx,
      order,
      change,
      { ...patch, ...row, status: "RUNNING" },
      { waitsFor },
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
  args: { ...customerSaid, makeMissing },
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
      if (order.status === "RUNNING") {
        await log(order, "AGREED", { text: name });
        return ok(await saveOrder(ctx, order, change, agreed));
      }
      return begin(ctx, change, "AGREED", agreed, args);
    }),
});

/** Start before they agreed. The history keeps who did. */
export const startAnyway = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, makeMissing },
  returns: orderOutcome,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    changeOrder(ctx, { action: "startAnyway", args }, (change) =>
      begin(
        ctx,
        change,
        "STARTED_BEFORE_AGREED",
        { agreement: "STARTED_ANYWAY" },
        args,
      ),
    ),
});

/**
 * They said no. What we kept is asked again, on a new version: the one they
 * have stays as it was sent.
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
          given: new Map([...behind].map((key) => [key, null])),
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
