/**
 * The yes for a low price in an order, with the rules of a quotation
 * (`lowPrice.ts`): nobody says yes to their own price, except the only person
 * who may, and it stands for exactly these prices, costs, discounts and
 * numbers. A no gives the prices back to the Price setter.
 */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { costOfQuantity, quotationMoney } from "../model/sales/money";
import { lineKey, saysPrice, type Answer } from "../model/sales/orders";
import { linesUnder } from "../model/sales/orderSums";
import { isOnlyApprover } from "./lowPrice";
import {
  readQuestions,
  type OrderContent,
  type QuestionRow,
} from "./ordersContent";
import type { Order, OrderChange } from "./ordersShared";
import { hasNoCost, lowPriceLimit, priceMakers } from "./ordersSums";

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
  const lines = drafts.map(({ no, quantity, cost }) => {
    const price = prices.find(({ line }) => line === no)?.price;
    return {
      quantity,
      eachSatang: price?.eachSatang ?? 0,
      discount: price?.discount,
      costSatang: cost && costOfQuantity(quantity, cost),
    };
  });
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
