/**
 * The low price of an order, with the rules of a quotation (`lowPrice.ts`):
 * nobody says yes to their own price, except the only person who may, and it
 * stands for exactly these prices, costs, discounts and numbers. A no gives
 * the prices back to the Price setter. Registers no functions.
 */
import type { Doc } from "../_generated/dataModel";
import {
  costKnown,
  type QuotationProfit,
  pricedLine,
  quotationMoney,
} from "../model/sales/money";
import {
  amountOf,
  quantityOf,
  QUESTIONS,
  type Compared,
  lineKey,
  saysPrice,
  type Answer,
} from "../model/sales/orders";
import { type SumsFacts, linesUnder } from "../model/sales/orderSums";
import { replacesCost } from "../model/sales/quotations";
import { readCosts, readLines, readSettings } from "./content";
import { limitFor, priceKeyOf, isOnlyApprover } from "./lowPrice";
import {
  type OrderContent,
  type OrderDraft,
  type QuestionRow,
  readQuestions,
} from "./ordersContent";
import { itemOf, sameItem, type Item } from "./ordersPrices";

import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { Order, OrderChange } from "./ordersShared";

/**
 * Who made the prices of an order: who answered about them, or changed it, and
 * who made one in its quotation or in an earlier order.
 */
export const priceMakers = (
  questions: readonly Pick<QuestionRow, "kind" | "answer" | "asked">[],
  prices: readonly { readonly by?: string | undefined }[],
): string[] => [
  ...questions.flatMap(({ kind, answer, asked }) => {
    if (kind === "LOW_PRICE") return asked ? [asked.byUserId] : [];
    const { money, step } = QUESTIONS[kind];
    return money && step !== "APPROVE" && answer ? [answer.byUserId] : [];
  }),
  ...prices.flatMap(({ by }) => by ?? []),
];

/**
 * What the profit of an order is held against now. Nobody gains by a limit
 * they lowered themselves, so it depends on who made the prices (`limitFor`).
 */
export const lowPriceLimit = async (
  ctx: TenantFunctionContext,
  makers: readonly string[],
  now: number | undefined,
) => limitFor(ctx, await readSettings(ctx), makers, now);
/**
 * The same to read it. A query has no clock to say who is the only Price
 * approver, but without an asked question no other limit counted.
 */
export const shownLowPriceLimit = (
  ctx: TenantFunctionContext,
  questions: readonly QuestionRow[],
  prices: OrderContent["prices"],
) =>
  lowPriceLimit(
    ctx,
    questions.some(({ kind }) => kind === "LOW_PRICE")
      ? priceMakers(questions, prices)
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
  /** See `replacesKnown`. */
  readonly replaced?: boolean;
}
export const orderPriceKey = (
  drafts: readonly Pick<OrderDraft, "no" | "quantity" | "cost">[],
  { prices, discount, earlyBps, replaced = false }: OrderPrices,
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
    { earlyBps, replaced },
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

/** Nothing in the profit says what such an item costs. */
export const hasNoCost = ({ cost }: Pick<OrderDraft, "cost">) =>
  cost === null || !costKnown(cost);

/** The items with a known cost in what is agreed, or else in the quotation. */
async function costedBefore(
  ctx: TenantFunctionContext,
  { quotation }: Pick<Order, "quotation">,
  agreed: OrderContent | null,
): Promise<Item[]> {
  if (agreed)
    return agreed.lines
      .filter((_, index) => !hasNoCost(agreed.drafts[index]!))
      .map(itemOf);
  if (!quotation) return [];
  const [lines, costs] = await Promise.all([
    readLines(ctx, quotation.versionId),
    readCosts(ctx, quotation.versionId),
  ]);
  return lines.filter(({ _id, chosen }) => {
    const cost = costs.get(_id);
    return (
      cost &&
      costKnown({ eachE4: cost.eachE4[chosen] ?? null, extras: cost.extras })
    );
  });
}
/**
 * The rule of a quotation (`replacesCost`) for an order: an item with a known
 * cost is not in it any more, and one without has a price that was said here.
 * It may be the same one under another word or unit.
 */
async function replacesKnown(
  ctx: TenantFunctionContext,
  order: Pick<Order, "quotation">,
  drafts: readonly OrderDraft[],
  { prices, made }: Pick<Compared, "prices" | "made">,
  agreed: OrderContent | null,
) {
  const lines = drafts.map((draft) => ({
    addedBy:
      made.get(draft.no)?.here && hasNoCost(draft)
        ? ("PRICE" as const)
        : ("COST" as const),
    quantities: [{ eachSatang: prices.get(draft.no)?.eachSatang }],
  }));
  if (!replacesCost(true, lines)) return false;
  return (await costedBefore(ctx, order, agreed)).some(
    (was) => !drafts.some((draft) => sameItem(was, draft)),
  );
}

/**
 * Whether these prices need a yes: the profit is under the limit, or an item
 * with a known cost was replaced. An item without a known cost counts in the
 * total and not in the profit, as in a quotation: an order of which no cost is
 * known asks nobody.
 */
export async function lowPriceFacts(
  ctx: TenantFunctionContext,
  order: Pick<Order, "quotation">,
  drafts: readonly OrderDraft[],
  prices: OrderPrices & Pick<Compared, "made">,
  profit: Pick<QuotationProfit, "under">,
  /** The version that is agreed: its price was allowed, or was not low. */
  agreed: OrderContent | null = null,
): Promise<SumsFacts["low"]> {
  const replaced = await replacesKnown(ctx, order, drafts, prices, agreed);
  if (!profit.under && !replaced) return undefined;
  const priceKey = await orderPriceKey(drafts, { ...prices, replaced });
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
    : { priceKey, replaced };
}

/* ---------- the yes, or the no ---------- */

/** Whoever made it low, answered about its prices, or made one before. */
export const madeLowPrice = (
  questions: readonly QuestionRow[],
  prices: OrderContent["prices"],
  about: Pick<QuestionRow, "asked">,
  userId: string,
) =>
  about.asked?.byUserId === userId ||
  priceMakers(questions, prices).some((maker) => maker === userId);

export async function isOwnLowPrice(
  ctx: TenantFunctionContext,
  {
    order,
    content,
    actor,
    now,
  }: Pick<OrderChange, "actor" | "now"> & {
    readonly order: Order;
    readonly content: OrderContent;
  },
  about: QuestionRow,
) {
  return (
    madeLowPrice(
      await readQuestions(ctx, order._id),
      content.prices,
      about,
      actor,
    ) && !(await isOnlyApprover(ctx, now))
  );
}

/**
 * After a no the Price setter says the price of the low items again, and of
 * those without a known cost that came for one with.
 */
export async function refusedLowPrice(
  ctx: TenantFunctionContext,
  {
    order,
    content: { drafts, prices, sums },
    now,
  }: Pick<OrderChange, "now"> & {
    readonly order: Order;
    readonly content: OrderContent;
  },
  { replaced }: Pick<QuestionRow, "replaced">,
) {
  const questions = await readQuestions(ctx, order._id);
  const limitBps = await lowPriceLimit(
    ctx,
    priceMakers(questions, prices),
    now,
  );
  const { earlyBps } = sums.terms;
  const lines = drafts.map(({ no, quantity, cost }) =>
    pricedLine(quantity, prices.find(({ line }) => line === no)?.price, cost),
  );
  const worked = quotationMoney(lines, {
    discount: sums.discount,
    earlyBps,
    limitBps,
  });
  const came = replaced
    ? drafts.filter(
        (draft) =>
          hasNoCost(draft) &&
          questions.some(
            ({ line, kind, answer }) =>
              line === draft.no && saysPrice(kind, answer),
          ),
      )
    : [];
  const low = new Set([
    ...came.map(({ no }) => no),
    ...(worked && (worked.profit.under || !replaced)
      ? linesUnder(
          worked.money,
          lines.map(({ costSatang }) => costSatang),
          limitBps,
          earlyBps,
        ).map((index) => drafts[index]!.no)
      : []),
  ]);
  const keys = [...low].map((no) => lineKey("price", no));
  return {
    drafts: drafts.map((draft) =>
      low.has(draft.no) ? { ...draft, asksPrice: true } : draft,
    ),
    given: new Map<string, Answer | null>(keys.map((key) => [key, null])),
    askNow: new Set(keys),
    reopenTo: "ASKED" as const,
  };
}
