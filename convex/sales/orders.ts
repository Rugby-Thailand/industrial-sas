/**
 * The customer's order: written down from an accepted quotation or typed, and
 * saved while it is checked. All of it is Customer contact's. The answers are
 * in `ordersQuestions.ts`, confirming in `ordersConfirm.ts`.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { nextNumber } from "../lib/documentNumbers";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import { amountOf, ORDER_LIMITS as LIMITS } from "../model/sales/orders";
import type { QuantityCost } from "../model/sales/money";
import {
  judgeOrder,
  orderProduct,
  quantityOk,
  readOrderContent,
  writeOrder,
  type Judged,
  type OrderDraft,
  type SumsDraft,
} from "./ordersContent";
import { depositCame } from "./ordersDepositRows";
import { readAgreed, withNumbersOf } from "./ordersChangeRows";
import { lessThanPacked } from "./ordersChangeWork";
import { placeReader } from "./ordersPlaces";
import {
  agreedItems,
  quotedItems,
  sameItem,
  sameWords,
  soldBefore,
  type Sold,
} from "./ordersPrices";
import {
  changeOrder,
  onOrder,
  orderArgs,
  orderOutcome,
  runOrderCommand,
  saveOrder,
  type Order,
  type OrderChange,
  type OrderDone,
} from "./ordersShared";
import { orderCameBy } from "./ordersValidators";
import { historyOf, loadQuotation, loadVersion, saveQuotation } from "./shared";
import {
  defined,
  refuse,
  todayOf,
  wholeNumber,
  words,
  type Refusal,
  commandArgs,
} from "./common";
import { readLines } from "./content";
import { lineFields, quantityFields } from "./validators";

const NUMBER = {
  docType: "SALES_ORDER",
  format: { prefix: "SO", period: "NONE", digits: 4 },
} as const;
const TYPED_TERMS = { paymentDays: 30 };

/** As people look for it: without spaces, whatever the case. */
export const poKeyOf = (poNumber: string) =>
  poNumber.normalize("NFKC").replace(/\s+/g, "").toUpperCase();

const line = v.object({
  /** The line's own number; left out for a new one. */
  no: v.optional(v.number()),
  ...lineFields,
  quantity: v.object(quantityFields),
  /** The price each on their paper, when there is one. */
  theirSatang: v.optional(v.number()),
  deliveries: v.array(
    v.object({
      no: v.optional(v.number()),
      quantity: v.object(quantityFields),
      /** Left out: they did not say a day. */
      wantedOn: v.optional(v.string()),
      place: v.optional(v.string()),
      /** One of the customer's places. Without `place` it gives its name. */
      siteId: v.optional(v.id("customerSites")),
      /** So many come from stock that is here. The rest is made. */
      fromStock: v.optional(v.object(quantityFields)),
    }),
  ),
  /**
   * What has no day is only made when the customer needs it. Left out: it is
   * made now and kept for them.
   */
  whenNeeded: v.optional(v.boolean()),
});
export const orderContent = {
  poNumber: v.optional(v.string()),
  cameBy: v.optional(orderCameBy),
  said: v.optional(v.string()),
  /** All of them: one that is left out goes away. */
  lines: v.array(line),
};
export type TypedOrder = {
  readonly poNumber?: string;
  readonly cameBy?: Order["cameBy"];
  readonly said?: string;
  readonly lines: readonly (typeof line.type)[];
};

/** A line that was saved keeps its number, and a new one gets the next. */
function numberer(last: number) {
  const used = new Set<number>();
  return {
    last: () => last,
    next: (given: number | undefined, allowed: readonly number[]) => {
      const no = given ?? (last += 1);
      if (used.has(no) || (given !== undefined && !allowed.includes(given)))
        return null;
      used.add(no);
      return no;
    },
  };
}

/**
 * The lines as they were typed, checked, each with the price we know. `before`
 * are those whose numbers may be used again.
 */
export async function readTyped(
  ctx: TenantFunctionContext,
  order: Pick<Order, "customerId" | "quotation" | "lastLine" | "lastDelivery"> &
    Partial<Pick<Order, "_id" | "number" | "running">>,
  input: TypedOrder,
  before: readonly OrderDraft[],
  now: number,
): Promise<
  Result<
    {
      readonly drafts: OrderDraft[];
      readonly head: Pick<Order, "lastLine" | "lastDelivery"> & {
        readonly poNumber: string | undefined;
        readonly poKey: string | undefined;
        readonly cameBy: Order["cameBy"] | undefined;
      };
      readonly said: string | undefined;
    },
    Refusal
  >
> {
  const poNumber = words(input.poNumber, LIMITS.short);
  if (poNumber === null) return refuse("FIELD_INVALID", "poNumber");
  const said = words(input.said, LIMITS.text);
  if (said === null) return refuse("FIELD_INVALID", "said");
  if (input.lines.length > LIMITS.lines) return refuse("TOO_MANY_LINES");
  if (
    input.lines.reduce((sum, { deliveries }) => sum + deliveries.length, 0) >
    LIMITS.deliveries
  )
    return refuse("TOO_MANY_DELIVERIES");

  const lineNo = numberer(order.lastLine);
  const deliveryNo = numberer(order.lastDelivery);
  const prices = priceReader(ctx, order, now);
  const places = placeReader(ctx, order.customerId);
  const drafts: OrderDraft[] = [];
  for (const [index, typed] of input.lines.entries()) {
    const at = `lines.${index}`;
    const no = lineNo.next(
      typed.no,
      before.map((one) => one.no),
    );
    if (no === null) return refuse("FIELD_INVALID", `${at}.no`);
    const old = before.find((one) => one.no === no);
    const text = words(typed.text, LIMITS.text);
    if (!text) return refuse("FIELD_INVALID", `${at}.text`);
    const unit = words(typed.unit, LIMITS.unit);
    if (!unit) return refuse("FIELD_INVALID", `${at}.unit`);
    const { kind, productId, quantity, theirSatang } = typed;
    if (
      productId !== undefined &&
      productId !== old?.productId &&
      (kind !== "PRODUCT" ||
        (await orderProduct(ctx, order, productId)) === null)
    )
      return refuse("FIELD_INVALID", `${at}.productId`);
    if (!quantityOk(quantity)) return refuse("FIELD_INVALID", `${at}.quantity`);
    if (
      theirSatang !== undefined &&
      !wholeNumber(theirSatang, 1, LIMITS.eachSatang)
    )
      return refuse("FIELD_INVALID", `${at}.theirSatang`);

    const deliveries = [];
    for (const [place, delivery] of typed.deliveries.entries()) {
      const where = `${at}.deliveries.${place}`;
      const own = deliveryNo.next(
        delivery.no,
        old?.deliveries.map((one) => one.no) ?? [],
      );
      if (own === null) return refuse("FIELD_INVALID", `${where}.no`);
      if (!quantityOk(delivery.quantity))
        return refuse("FIELD_INVALID", `${where}.quantity`);
      if (delivery.wantedOn !== undefined && !isIsoDate(delivery.wantedOn))
        return refuse("FIELD_INVALID", `${where}.wantedOn`);
      const was = old?.deliveries.find((one) => one.no === own);
      const to = await places(delivery, was);
      if (typeof to === "string")
        return refuse("FIELD_INVALID", `${where}.${to}`);
      const { fromStock } = delivery;
      if (
        fromStock &&
        (kind !== "PRODUCT" ||
          !quantityOk(fromStock) ||
          amountOf(fromStock) > amountOf(delivery.quantity))
      )
        return refuse("FIELD_INVALID", `${where}.fromStock`);
      deliveries.push({
        no: own,
        quantity: delivery.quantity,
        wantedOn: delivery.wantedOn,
        ...to,
        fromStock,
      });
    }
    if (typed.whenNeeded && kind !== "PRODUCT")
      return refuse("FIELD_INVALID", `${at}.whenNeeded`);
    const amount = amountOf(quantity);
    if (
      deliveries.reduce((sum, one) => sum + amountOf(one.quantity), 0) > amount
    )
      return refuse("MORE_THAN_ORDERED", `${at}.deliveries`);

    // A line that is only words now has no product any more.
    const item = {
      text,
      unit,
      productId: kind === "PRODUCT" ? productId : undefined,
    };
    const same = old !== undefined && old.kind === kind && sameItem(old, item);
    const price =
      same &&
      // Chosen for what was only words, it is looked up again.
      old.productId === item.productId &&
      amountOf(old.quantity) === amount &&
      old.known
        ? { known: old.known, cost: old.cost }
        : await prices(item, amount, no);
    drafts.push({
      no,
      kind,
      ...item,
      quantity,
      deliveries,
      theirSatang,
      ...price,
      asksPrice: same && old.asksPrice,
      whenNeeded: typed.whenNeeded ? true : undefined,
    });
  }
  return ok({
    drafts,
    head: {
      poNumber,
      poKey: poNumber && poKeyOf(poNumber),
      cameBy: input.cameBy,
      lastLine: lineNo.last(),
      lastDelivery: deliveryNo.last(),
    },
    said,
  });
}

/**
 * The price of the order's quotation, or of what is agreed when that is
 * changed; else the last one of this customer.
 */
function priceReader(
  ctx: TenantFunctionContext,
  order: Pick<Order, "customerId" | "quotation"> &
    Partial<Pick<Order, "_id" | "number" | "running">>,
  now: number,
) {
  const inQuotation = async () =>
    order.quotation ? await quotedItems(ctx, order.quotation) : [];
  const agreed = async ({ versionId, number }: Doc<"salesOrders">) =>
    versionId === undefined
      ? []
      : agreedItems(
          number,
          ...(await Promise.all([
            readOrderContent(ctx, versionId),
            inQuotation(),
          ])),
        );
  /** The product, when it was chosen for what had only words, and other ones. */
  const chosenFor = async (
    { productId, text }: Sold,
    chosen: Id<"finishedGoodsProducts"> | undefined,
  ) => {
    if (productId !== undefined || chosen === undefined) return undefined;
    const product = await ctx.tenantDb.getX<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      chosen,
    );
    return sameWords(product.name, text) ? undefined : chosen;
  };
  let quoted: Promise<(Sold & { readonly no?: number })[]> | undefined;
  let before: Promise<Sold[]> | undefined;
  return async (
    item: Parameters<typeof sameItem>[0],
    amount: number,
    no?: number,
  ): Promise<{
    known: OrderDraft["known"];
    cost: QuantityCost | null;
  }> => {
    quoted ??= order.running ? agreed(order.running) : inQuotation();
    const same = (await quoted).filter((one) => sameItem(one, item));
    let found: Sold | undefined =
      same.find((one) => one.no !== undefined && one.no === no) ?? same[0];
    if (found === undefined) {
      before ??= soldBefore(
        ctx,
        order.customerId,
        defined({ today: todayOf(ctx, now), except: order._id }),
      );
      found = (await before).find((one) => sameItem(one, item));
    }
    if (found === undefined) return { known: undefined, cost: null };
    const { known, cost } = found.priceFor(amount);
    const chosen = await chosenFor(found, item.productId);
    const ask = known.ask || chosen !== undefined;
    return { known: defined({ ...known, ask, chosen }), cost: await cost() };
  };
}

const quotationLog = (
  ctx: TenantFunctionContext,
  { now, actor }: OrderChange,
) => historyOf(ctx, now, { byUserId: actor });

/** A new order with its first version. Everything was checked before. */
async function insertOrder(
  ctx: TenantFunctionContext,
  { now, actor, log }: OrderChange,
  input: Pick<Order, "customerId"> & {
    readonly quotation?: Order["quotation"] | undefined;
    readonly head: Pick<Order, "lastLine" | "lastDelivery"> & {
      readonly poNumber?: string | undefined;
      readonly poKey?: string | undefined;
      readonly cameBy?: Order["cameBy"] | undefined;
    };
    readonly judged: Judged;
  },
): Promise<OrderDone> {
  const { tenantDb } = ctx;
  const number = await nextNumber(tenantDb, {
    ...NUMBER,
    date: todayOf(ctx, now),
  });
  const orderId = (await tenantDb.insert(
    "salesOrders",
    defined({
      number,
      customerId: input.customerId,
      quotation: input.quotation,
      ...input.head,
      status: "CHECK" as const,
      group: "OPEN" as const,
      revision: 0,
      answers: 0,
      versionNo: 1,
      asksDays: false,
      items: [],
      moreItems: 0,
      open: [],
      contactUserId: actor,
      createdAt: now,
      createdByUserId: actor,
      updatedAt: now,
      updatedByUserId: actor,
    }),
  )) as Id<"salesOrders">;
  const versionId = (await tenantDb.insert("salesOrderVersions", {
    orderId,
    no: 1,
    createdAt: now,
  })) as Id<"salesOrderVersions">;
  const { row, waitsFor } = await writeOrder(ctx, {
    orderId,
    versionId,
    before: null,
    judged: input.judged,
    change: { now, actor },
  });
  const order = (await tenantDb.getX<Order>("salesOrders", orderId))!;
  await log(order, "CREATED", { text: input.quotation?.number });
  return saveOrder(
    ctx,
    order,
    { now, actor },
    { ...row, versionId },
    { waitsFor },
  );
}

/** An order without a quotation: from a call, a message or a paper. */
export const create = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesOrders" },
  args: { ...commandArgs, customerId: v.id("customers"), ...orderContent },
  returns: orderOutcome,
  handler: (ctx, args) =>
    runOrderCommand(
      ctx,
      { operation: "create", args, fields: ["customerId", "lines"] },
      async (change) => {
        const { customerId } = args;
        const customer = await ctx.tenantDb.get<Doc<"customers">>(
          "customers",
          customerId,
        );
        if (customer === null) return refuse("FIELD_INVALID", "customerId");
        if (customer.status !== "ACTIVE") return refuse("CUSTOMER_ARCHIVED");
        const typed = await readTyped(
          ctx,
          { customerId, lastLine: 0, lastDelivery: 0 },
          args,
          [],
          change.now,
        );
        if (!typed.ok) return typed;
        const { drafts, head, said } = typed.value;
        const judged = await judgeOrder(
          ctx,
          { customerId },
          {
            drafts,
            sums: { terms: TYPED_TERMS, said },
            asksDays: false,
            by: change.actor,
          },
        );
        if (!judged.ok) return judged;
        return ok(
          await insertOrder(ctx, change, {
            customerId,
            head,
            judged: judged.value,
          }),
        );
      },
    ),
});

/**
 * The order of an accepted quotation, as it was accepted. The quotation is
 * locked with it. A day the quotation does not promise is not filled in.
 */
export const fromQuotation = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: {
    table: "salesQuotations",
    id: ({ quotationId }) => quotationId,
  },
  args: {
    ...commandArgs,
    quotationId: v.id("salesQuotations"),
    /** The `revision` of the quotation. */
    expectedRevision: v.number(),
    cameBy: v.optional(orderCameBy),
  },
  returns: orderOutcome,
  handler: (ctx, args) =>
    runOrderCommand(
      ctx,
      { operation: "fromQuotation", args, fields: ["quotation", "lines"] },
      async (change) => {
        const from = await loadQuotation(ctx, args.quotationId);
        if (from === null) return refuse("NOT_FOUND");
        if (from.revision !== args.expectedRevision)
          return refuse("VERSION_CONFLICT");
        if (from.status !== "ACCEPTED") return refuse("STEP_IS_OVER");
        const customer = await ctx.tenantDb.get<Doc<"customers">>(
          "customers",
          from.customerId,
        );
        if (customer?.status !== "ACTIVE") return refuse("CUSTOMER_ARCHIVED");
        const version = await loadVersion(ctx, from);
        const { customerId } = from;
        const { deliveryOn } = version.terms;
        const quotation = defined({
          quotationId: from._id,
          versionId: version._id,
          number: from.number,
          deliveryOn,
        });
        const prices = priceReader(ctx, { customerId, quotation }, change.now);
        const drafts: OrderDraft[] = [];
        for (const [index, one] of (
          await readLines(ctx, version._id)
        ).entries()) {
          const { units, scale } = one.quantities[one.chosen]!;
          const quantity = { units, scale };
          drafts.push({
            no: index + 1,
            kind: one.kind,
            productId: one.productId,
            text: one.text,
            unit: one.unit,
            quantity,
            deliveries: deliveryOn
              ? [{ no: index + 1, quantity, wantedOn: deliveryOn }]
              : [],
            asksPrice: false,
            ...(await prices(one, amountOf(quantity))),
          });
        }
        const sums: SumsDraft = {
          terms: version.terms,
          said: from.answer?.message,
          quoted: version.discount && {
            discount: version.discount,
            amounts: drafts.map(({ quantity }) => amountOf(quantity)),
          },
        };
        const judged = await judgeOrder(
          ctx,
          { customerId, quotation },
          { drafts, sums, asksDays: false },
        );
        if (!judged.ok) return judged;
        const poNumber = from.answer?.poNumber;
        const done = await insertOrder(ctx, change, {
          customerId,
          quotation,
          head: {
            poNumber,
            poKey: poNumber && poKeyOf(poNumber),
            cameBy: args.cameBy ?? (from.answer?.byLink ? "LINK" : undefined),
            lastLine: drafts.length,
            lastDelivery: deliveryOn ? drafts.length : 0,
          },
          judged: judged.value,
        });
        await saveQuotation(ctx, from, change, {
          status: "ORDERED",
          orderId: done.orderId,
        });
        await quotationLog(ctx, change)(from, "ORDERED");
        return ok(done);
      },
    ),
});

/**
 * What the customer orders, all of it. An answer that was given in between
 * stays, unless what it was about has changed.
 */
export const save = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...orderArgs, ...orderContent },
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "save", args, fields: ["lines", "poNumber"] },
      async ({ order, version, ...change }) => {
        const before = await readOrderContent(ctx, version._id);
        const agreed = order.running && (await readAgreed(ctx, order.running));
        const typed = await readTyped(
          ctx,
          order,
          args,
          agreed ? withNumbersOf(before.drafts, agreed.drafts) : before.drafts,
          change.now,
        );
        if (!typed.ok) return typed;
        const less =
          agreed && (await lessThanPacked(ctx, order, agreed, typed.value));
        if (less) return less;
        const { drafts, head, said } = typed.value;
        const { terms, quoted } = before.sums;
        const judged = await judgeOrder(ctx, order, {
          drafts,
          sums: { terms, quoted, said },
          asksDays: order.asksDays,
          by: change.actor,
        });
        if (!judged.ok) return judged;
        const { row, waitsFor } = await writeOrder(ctx, {
          orderId: order._id,
          versionId: version._id,
          before,
          judged: judged.value,
          change,
        });
        await change.log(order, "CHANGED");
        return ok(
          await saveOrder(
            ctx,
            order,
            change,
            { ...head, ...row },
            { waitsFor },
          ),
        );
      },
    ),
});

/** Not an order after all. Its quotation can be ordered again. */
export const drop = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: orderArgs,
  returns: orderOutcome,
  handler: (ctx, args) =>
    changeOrder(
      ctx,
      { action: "drop", args },
      async ({ order, version: _version, ...change }) => {
        // Money that came has to go somewhere first.
        if ((await depositCame(ctx, order._id)) > 0)
          return refuse("DEPOSIT_CAME");
        const quotation =
          order.quotation &&
          (await loadQuotation(ctx, order.quotation.quotationId));
        if (quotation?.orderId === order._id) {
          await saveQuotation(ctx, quotation, change, {
            status: "ACCEPTED",
            orderId: undefined,
          });
          await quotationLog(ctx, change)(quotation, "ORDER_DROPPED");
        }
        await change.log(order, "DROPPED");
        return ok(
          await saveOrder(
            ctx,
            order,
            change,
            { status: "DROPPED", open: [] },
            { waitsFor: [] },
          ),
        );
      },
    ),
});
