/**
 * What follows from what is on an order: the open questions, the prices and
 * days after the answers, and the sums. Everything that changes an order ends
 * in `judgeOrder` and then in `writeOrder` (`ordersWrite.ts`), so a question
 * can never be forgotten. Writes nothing and registers no functions.
 */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import { pricedLine, withoutLines, quotationMoney } from "../model/sales/money";
import { withSums } from "../model/sales/orderSums";
import {
  amountOf,
  compareOrder,
  differsOf,
  type Answer,
  type Answers,
  type Compared,
} from "../model/sales/orders";
import { productForJob } from "../stock";
import { refuse, type Refusal } from "./common";
import {
  readOrderContent,
  readQuestions,
  type OrderDraft,
  type OrderSums,
  type QuestionRow,
  type SumsDraft,
} from "./ordersContent";
import {
  creditFacts,
  customerCredit,
  type CustomerCredit,
} from "./ordersCredit";
import { lowPriceFacts, lowPriceLimit, priceMakers } from "./ordersLowPrice";
import { itemKey } from "./ordersPrices";
import type { Order } from "./ordersShared";
import { stockAmountProblem } from "./ordersWork";

export interface Judged {
  readonly drafts: readonly OrderDraft[];
  readonly sums: SumsDraft;
  readonly asksDays: boolean;
  readonly compared: Compared;
  readonly money: OrderSums["money"];
  readonly rows: readonly QuestionRow[];
  readonly given: ReadonlyMap<string, Answer | null>;
}

/**
 * Compare the order as it would be with what we quoted. Writes nothing.
 * `given` are answers that come with this change; `null` takes one back. With
 * `running` it is compared with what is agreed there, so only what is changed
 * is asked, and the sums only when they got bigger or other than agreed. `by`
 * is who changes the items or a price with it (`lowPriceLimit`).
 */
export async function judgeOrder(
  ctx: TenantFunctionContext,
  order: Pick<Order, "customerId" | "quotation"> & {
    readonly _id?: Id<"salesOrders">;
    readonly running?: Pick<Order, "versionId">;
  },
  {
    drafts,
    sums,
    asksDays,
    given = new Map(),
    rows: from,
    by,
    creditOf = (customerId) => customerCredit(ctx, customerId),
  }: Pick<Judged, "drafts" | "sums" | "asksDays"> &
    Partial<Pick<Judged, "given" | "rows">> & {
      readonly by?: Id<"users">;
      /** Read once for several orders of one customer. */
      readonly creditOf?: (
        customerId: Id<"customers">,
      ) => Promise<CustomerCredit>;
    },
): Promise<Result<Judged, Refusal>> {
  const agreed = order.running?.versionId
    ? await readOrderContent(ctx, order.running.versionId)
    : null;
  const [all, products] = await Promise.all([
    from ?? (order._id ? readQuestions(ctx, order._id) : []),
    Promise.all(
      drafts.map(async ({ no, kind, productId }) => {
        const found =
          kind === "PRODUCT" && productId
            ? await productForJob(ctx, productId)
            : null;
        const make = agreed?.lines.find((line) => line.no === no)?.make;
        // What is made of it already is no question, whatever became of it.
        const known = make?.productId === productId ? make : undefined;
        return found && (known || found.product.status === "ACTIVE")
          ? {
              id: found.product._id,
              unit: found.product.unit,
              perPallet: found.perPallet ?? known?.perPallet ?? null,
            }
          : undefined;
      }),
    ),
  ]);
  // One about a delivery that came later follows from no comparison.
  const rows = all.filter(({ kind }) => kind !== "SEND");
  const agreedOn = (no: number) =>
    agreed?.deliveries.find((delivery) => delivery.no === no)?.on;
  const [firstOn] = (agreed?.deliveries ?? [])
    .flatMap(({ on }) => on ?? [])
    .sort();
  const answers: Answers = new Map(
    rows.map(({ key, basis, answer, credit }) => [
      key,
      {
        basis,
        answer: given.has(key) ? (given.get(key) ?? undefined) : answer,
        by: given.has(key) ? by : answer?.byUserId,
        credit,
        isNew: given.has(key),
      },
    ]),
  );
  const alone = compareOrder(
    {
      fromQuotation: order.quotation !== undefined || agreed !== null,
      change: agreed ? { firstOn } : undefined,
      quotedOn: order.quotation?.deliveryOn,
      discount: sums.quoted && {
        value: sums.quoted.discount,
        lines: sums.quoted.lines,
      },
      asksDays,
      lines: drafts.map((draft, index) => ({
        ...draft,
        amount: amountOf(draft.quantity),
        product: products[index],
        item: itemKey(draft),
        deliveries: draft.deliveries.map(({ no, quantity, wantedOn }) => ({
          no,
          amount: amountOf(quantity),
          wantedOn,
          agreedOn: agreedOn(no),
        })),
      })),
    },
    answers,
  );
  for (const [index, draft] of drafts.entries()) {
    const productId = alone.makes.get(draft.no)?.productId ?? draft.productId;
    const product = products[index];
    const problem = await stockAmountProblem(
      ctx,
      productId,
      draft,
      `lines.${index}.`,
      product?.id === productId ? product?.unit : undefined,
    );
    if (problem) return problem;
  }
  const makers = priceMakers(
    rows.filter(({ key, kind }) => kind === "LOW_PRICE" || !given.has(key)),
    [...alone.made.values()].filter((made) => made !== null),
  );
  const limitBps = await lowPriceLimit(
    ctx,
    by ? [...makers, by] : makers,
    Date.now(),
  );
  const { earlyBps } = sums.terms;
  const workOut = (depositBps: number | undefined) =>
    quotationMoney(
      drafts.map(({ no, quantity, cost }) =>
        pricedLine(quantity, alone.prices.get(no), cost),
      ),
      { discount: alone.discount, depositBps, earlyBps, limitBps },
    );
  const before = workOut(sums.terms.depositBps);
  if (before === null) return refuse("TOO_LARGE");
  const { totalSatang } = before.money;
  const isMore = !agreed || totalSatang > agreed.sums.money.totalSatang;
  const [credit, low] = await Promise.all([
    isMore
      ? creditOf(order.customerId).then((one) => creditFacts(one, order._id))
      : undefined,
    lowPriceFacts(
      ctx,
      order,
      drafts,
      { ...alone, earlyBps },
      before.profit,
      agreed,
    ),
  ]);
  const compared = withSums(alone, { totalSatang, credit, low }, answers);
  const worked =
    compared.depositBps === undefined ? before : workOut(compared.depositBps)!;
  const money = withoutLines(worked.money);
  return ok({ drafts, sums, asksDays, compared, money, rows, given });
}

/** What they have to agree to when it is confirmed like this. */
export const judgedDiffers = ({ drafts, compared }: Judged) =>
  differsOf(
    drafts.map((draft) => ({
      ...draft,
      amount: amountOf(draft.quantity),
      price: compared.prices.get(draft.no) ?? undefined,
      deliveries: draft.deliveries.map(({ no, wantedOn }) => ({
        no,
        wantedOn,
        on: compared.days.get(no),
      })),
    })),
  );
