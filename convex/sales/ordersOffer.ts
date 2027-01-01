/** The money of one version of an order, for `ordersReads.get`. */
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { costOfQuantity, quotationMoney } from "../model/sales/money";
import { amountOf, paysEach } from "../model/sales/orders";
import { readMoney, readOrderCosts, readQuestions } from "./ordersContent";
import { readOrderFiles } from "./ordersFiles";
import type { Order, OrderVersion } from "./ordersShared";
import { shownLowPriceLimit } from "./ordersSums";
import { paperParties } from "./paper";
import { defined } from "./common";

const shownKnown = ({
  by: _by,
  chosen: _chosen,
  agreed: _agreed,
  ...known
}: NonNullable<Doc<"salesOrderPrices">["known"]>) => known;

/** Prices and sums, for who may see them. */
export async function offerOf(
  ctx: TenantFunctionContext,
  order: Order,
  version: OrderVersion,
  lines: readonly Doc<"salesOrderLines">[],
  profit: boolean,
  nameOf: (userId: string) => Promise<string>,
) {
  const { prices, sums } = await readMoney(ctx, version._id);
  const [files, paper, costs, limitBps] = await Promise.all([
    readOrderFiles(ctx, order._id),
    version.paper ??
      paperParties(ctx, order.customerId).then((parties) => ({
        ...parties,
        files: [],
      })),
    profit ? readOrderCosts(ctx, version._id) : null,
    profit
      ? readQuestions(ctx, order._id).then((questions) =>
          shownLowPriceLimit(ctx, questions, prices),
        )
      : 0,
  ]);
  const priceOf = (no: number) => prices.find(({ line }) => line === no);
  const worked = quotationMoney(
    lines.map(({ no, quantity }) => {
      const price = priceOf(no)?.price;
      const cost = costs?.find(({ line }) => line === no);
      return {
        quantity,
        eachSatang: price?.eachSatang ?? 0,
        discount: price?.discount,
        costSatang: cost ? costOfQuantity(quantity, cost) : null,
      };
    }),
    {
      discount: sums.discount,
      depositBps: sums.terms.depositBps,
      earlyBps: sums.terms.earlyBps,
      limitBps,
    },
  );
  return {
    prices,
    sums,
    offer: defined({
      lines: lines.map(({ no, quantity }, index) => {
        const {
          theirSatang,
          known,
          asksPrice = false,
          price,
        } = priceOf(no) ?? {};
        return defined({
          line: no,
          theirSatang,
          known: known && shownKnown(known),
          asksPrice,
          price,
          paysSatang: price && paysEach(price, amountOf(quantity)),
          netSatang: worked?.money.lines[index]?.netSatang ?? 0,
        });
      }),
      said: sums.said,
      discount: sums.discount,
      terms: {
        ...sums.terms,
        ...(sums.depositBps === undefined
          ? {}
          : { depositBps: sums.depositBps }),
      },
      money: sums.money,
      paper,
      files: await Promise.all(
        files.map(async ({ link, document }) => ({
          documentId: document._id,
          title: document.title,
          mimeType: document.mimeType,
          size: document.size,
          by: await nameOf(link.byUserId),
          at: link.at,
        })),
      ),
    }),
    costs: costs?.map(({ line, eachE4, extras }) => ({ line, eachE4, extras })),
    profit: profit && worked ? { ...worked.profit, limitBps } : undefined,
  };
}
