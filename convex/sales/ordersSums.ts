/**
 * The facts behind the questions about an order's sums: the customer's credit
 * limit with what they would owe, and a profit under the low-price limit. The
 * rules are in `model/sales/orderSums.ts`. Nothing here is an answer to
 * anybody: `ordersReads.ts` decides who gets what.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { QuotationProfit } from "../model/sales/money";
import {
  amountOf,
  quantityOf,
  QUESTIONS,
  type Compared,
  type OrderStatus,
} from "../model/sales/orders";
import type { SumsFacts } from "../model/sales/orderSums";
import { readCosts, readLines, readSettings } from "./content";
import { limitFor, priceKeyOf } from "./lowPrice";
import type { OrderContent, OrderDraft, QuestionRow } from "./ordersContent";
import type { Order } from "./ordersShared";

type LimitRow = Doc<"salesCreditLimits">;

/** The limit of a customer as it stands, with its history from new to old. */
export const creditLimits = (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  most = 1,
) =>
  ctx.tenantDb
    .byIndex<LimitRow>("salesCreditLimits", "by_orgId_customerId_no", [
      { field: "customerId", value: customerId },
    ])
    .take(most, "desc");

/** Confirmed and not closed. */
const COUNTS: readonly OrderStatus[] = ["SENT", "DEPOSIT", "RUNNING"];
/** More orders of one customer at once than one look adds up. */
const MAX_COUNTED = 200;

/**
 * What counts of one confirmed order against the limit: all of it, with VAT,
 * until it is closed. The app has no invoices and no payments yet; when it
 * has, what was paid goes off here and what is billed and not paid of a closed
 * order comes in `owedBy`.
 */
async function owedOf(
  ctx: TenantFunctionContext,
  { versionId, change }: Order,
) {
  // A change we confirmed counts too, when it makes the order bigger.
  const versions = [
    versionId,
    change && change.status !== "CHECK" ? change.versionId : undefined,
  ].filter((id) => id !== undefined);
  const sums = await Promise.all(
    versions.map((id) =>
      ctx.tenantDb
        .byIndex<Doc<"salesOrderSums">>(
          "salesOrderSums",
          "by_orgId_versionId",
          [{ field: "versionId", value: id }],
        )
        .unique(),
    ),
  );
  return Math.max(0, ...sums.map((one) => one?.money.totalSatang ?? 0));
}

/** What a customer has open with us, without the order that is looked at. */
export async function owedBy(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  except?: Id<"salesOrders">,
): Promise<{ owedSatang: number; orders: number; more: boolean }> {
  const found = await Promise.all(
    COUNTS.map((status) =>
      ctx.tenantDb
        .byIndex<Order>("salesOrders", "by_orgId_customerId_status", [
          { field: "customerId", value: customerId },
          { field: "status", value: status },
        ])
        .upTo(MAX_COUNTED),
    ),
  );
  const others = found
    .flatMap(({ rows }) => rows)
    .filter(({ _id }) => _id !== except);
  const sums = await Promise.all(others.map((order) => owedOf(ctx, order)));
  return {
    owedSatang: sums.reduce((sum, one) => sum + one, 0),
    orders: others.length,
    more: found.some(({ truncated }) => truncated),
  };
}

export async function creditFacts(
  ctx: TenantFunctionContext,
  {
    customerId,
    _id,
  }: Pick<Order, "customerId"> & { readonly _id?: Order["_id"] },
): Promise<SumsFacts["credit"]> {
  const [limit] = await creditLimits(ctx, customerId);
  // Most customers have none, and then their orders are not read.
  if (limit?.limitSatang === undefined) return undefined;
  const { owedSatang, more } = await owedBy(ctx, customerId, _id);
  return { limitSatang: limit.limitSatang, owedSatang, more };
}

/* ---------- a low price ---------- */

/** Who made the prices of an order: who answered about them, or changed it. */
export const priceMakers = (
  questions: readonly Pick<QuestionRow, "kind" | "answer" | "asked">[],
): Id<"users">[] =>
  questions.flatMap(({ kind, answer, asked }) => {
    if (kind === "LOW_PRICE") return asked ? [asked.byUserId] : [];
    const { money, step } = QUESTIONS[kind];
    return money && step !== "APPROVE" && answer ? [answer.byUserId] : [];
  });

/**
 * What the profit of an order is held against now. Nobody gains by a limit
 * they lowered themselves, so it depends on who made the prices (`limitFor`).
 */
export const lowPriceLimit = async (
  ctx: TenantFunctionContext,
  makers: readonly Id<"users">[],
  now: number | undefined,
) => limitFor(ctx, await readSettings(ctx), makers, now);
/**
 * The same to read it. A query has no clock to say who is the only Price
 * approver, but without an asked question no other limit counted.
 */
export const shownLowPriceLimit = (
  ctx: TenantFunctionContext,
  questions: readonly QuestionRow[],
) =>
  lowPriceLimit(
    ctx,
    questions.some(({ kind }) => kind === "LOW_PRICE")
      ? priceMakers(questions)
      : [],
    undefined,
  );

type Priced = Parameters<typeof priceKeyOf>[0][number];
/** An item as `priceKeyOf` compares them, however its number was typed. */
const priced = (
  amount: number,
  price: { eachSatang: number; discount?: Priced["discount"] },
  cost: OrderDraft["cost"],
): Priced => ({
  quantities: [{ ...quantityOf(amount), eachSatang: price.eachSatang }],
  chosen: 0,
  discount: price.discount,
  cost: cost && { eachE4: [cost.eachE4], extras: [...cost.extras] },
});

interface OrderPrices extends Pick<Compared, "prices" | "discount"> {
  /** Off for paying early, from the quotation. */
  readonly earlyBps: number | undefined;
}
export const orderPriceKey = (
  drafts: readonly Pick<OrderDraft, "no" | "quantity" | "cost">[],
  { prices, discount, earlyBps }: OrderPrices,
) =>
  priceKeyOf(
    drafts.map(({ no, quantity, cost }) =>
      priced(
        amountOf(quantity),
        (prices.get(no) as Parameters<typeof priced>[1] | null | undefined) ?? {
          eachSatang: 0,
        },
        cost,
      ),
    ),
    discount as Parameters<typeof priceKeyOf>[1],
    { earlyBps },
  );

/**
 * The same key of the quotation an order was made from. The customer accepted
 * that price, and it only went out with a yes or above the limit.
 */
async function quotedPriceKey(
  ctx: TenantFunctionContext,
  { versionId }: NonNullable<Order["quotation"]>,
) {
  const [lines, costs, version] = await Promise.all([
    readLines(ctx, versionId),
    readCosts(ctx, versionId),
    ctx.tenantDb.getX<Doc<"salesQuotationVersions">>(
      "salesQuotationVersions",
      versionId,
    ),
  ]);
  return priceKeyOf(
    lines.map(({ _id: line, quantities, chosen, discount }) => {
      const quantity = quantities[chosen]!;
      const cost = costs.get(line);
      return priced(
        amountOf(quantity),
        {
          eachSatang: quantity.eachSatang ?? 0,
          ...(discount ? { discount } : {}),
        },
        cost
          ? { eachE4: cost.eachE4[chosen] ?? null, extras: cost.extras }
          : null,
      );
    }),
    version.discount,
    { earlyBps: version.terms.earlyBps },
  );
}

/**
 * Whether these prices need a yes. An item without a known cost counts in the
 * total and not in the profit, as in a quotation: an order of which no cost is
 * known asks nobody.
 */
export async function lowPriceFacts(
  ctx: TenantFunctionContext,
  order: Pick<Order, "quotation">,
  drafts: readonly OrderDraft[],
  prices: OrderPrices,
  profit: Pick<QuotationProfit, "under">,
  /** The version that is agreed: its price was allowed, or was not low. */
  agreed: OrderContent | null = null,
): Promise<SumsFacts["low"]> {
  if (!profit.under) return undefined;
  const priceKey = await orderPriceKey(drafts, prices);
  if (
    agreed &&
    priceKey ===
      (await orderPriceKey(agreed.drafts, {
        prices: new Map(
          agreed.prices.map(({ line, price }) => [line, price ?? null]),
        ),
        discount: agreed.sums.discount,
        earlyBps: agreed.sums.terms.earlyBps,
      }))
  )
    return undefined;
  return order.quotation &&
    (await quotedPriceKey(ctx, order.quotation)) === priceKey
    ? undefined
    : { priceKey };
}
