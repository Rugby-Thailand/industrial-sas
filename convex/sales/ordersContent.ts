/**
 * What is on one version of an order, and what follows from it: the open
 * questions, the prices and days after the answers, and the sums. Everything
 * that changes an order ends in `judgeOrder` and `writeOrder`, so a question
 * can never be forgotten.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ok, type Result } from "../model/result";
import {
  costOfQuantity,
  quotationMoney,
  type QuantityCost,
} from "../model/sales/money";
import {
  amountOf,
  asksItself,
  compareOrder,
  differsOf,
  ORDER_LIMITS as LIMITS,
  orderWaitsFor,
  QUESTIONS,
  type Answer,
  type Answers,
  type Compared,
  type OrderStep,
  type Question,
} from "../model/sales/orders";
import { DELIVERY_LIMITS } from "../model/sales/deliveries";
import { LOW_PRICE_KEY, withSums } from "../model/sales/orderSums";
import { productForJob } from "../stock";
import { itemKey } from "./ordersPrices";
import type { Order, OrderChange } from "./ordersShared";
import {
  creditFacts,
  customerCredit,
  lowPriceFacts,
  lowPriceLimit,
  priceMakers,
  type CustomerCredit,
} from "./ordersSums";
import { defined, refuse, wholeNumber, type Refusal } from "./common";

type Line = Doc<"salesOrderLines">;
type Delivery = Doc<"salesOrderDeliveries">;
type PriceRow = Doc<"salesOrderPrices">;
type CostRow = Doc<"salesOrderCosts">;
export type QuestionRow = Doc<"salesOrderQuestions">;
export type OrderSums = Doc<"salesOrderSums">;
type VersionId = Id<"salesOrderVersions">;

/** An item as it is agreed on, before what follows from the answers. */
export interface OrderDraft extends Pick<
  Line,
  "no" | "kind" | "text" | "unit" | "quantity"
> {
  readonly productId?: Line["productId"] | undefined;
  readonly deliveries: readonly (Pick<Delivery, "no" | "quantity"> & {
    readonly wantedOn?: string | undefined;
    readonly place?: string | undefined;
    readonly siteId?: Delivery["siteId"] | undefined;
    readonly fromStock?: Delivery["fromStock"] | undefined;
  })[];
  readonly whenNeeded?: true | undefined;
  readonly theirSatang?: number | undefined;
  readonly known?: PriceRow["known"] | undefined;
  readonly asksPrice: boolean;
  readonly cost: QuantityCost | null;
}
export type SumsDraft = Pick<OrderSums, "terms"> & {
  readonly said?: string | undefined;
  readonly quoted?: OrderSums["quoted"] | undefined;
  readonly discountWas?: OrderSums["discountWas"] | undefined;
};

/* ---------- reading ---------- */

const ofVersion = (versionId: VersionId) => [
  { field: "versionId", value: versionId },
];
/** Items and deliveries: nothing in them is about money. */
export async function readGoods(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  versionId: VersionId,
) {
  const [lines, deliveries] = await Promise.all([
    ctx.tenantDb
      .byIndex<Line>(
        "salesOrderLines",
        "by_orgId_versionId_position",
        ofVersion(versionId),
      )
      .all(LIMITS.lines),
    ctx.tenantDb
      .byIndex<Delivery>(
        "salesOrderDeliveries",
        "by_orgId_versionId_no",
        ofVersion(versionId),
      )
      .all(LIMITS.deliveries),
  ]);
  return { lines, deliveries };
}
/** Only for somebody who may see a price, or for the sums. */
export async function readMoney(
  ctx: TenantFunctionContext,
  versionId: VersionId,
) {
  const [prices, sums] = await Promise.all([
    ctx.tenantDb
      .byIndex<PriceRow>(
        "salesOrderPrices",
        "by_orgId_versionId",
        ofVersion(versionId),
      )
      .all(LIMITS.lines),
    ctx.tenantDb
      .byIndex<OrderSums>(
        "salesOrderSums",
        "by_orgId_versionId",
        ofVersion(versionId),
      )
      .unique(),
  ]);
  if (sums === null) throw new Error("A version of an order has no sums");
  return { prices, sums };
}
/** Only for somebody who may see a cost. */
export const readOrderCosts = (
  ctx: TenantFunctionContext,
  versionId: VersionId,
) =>
  ctx.tenantDb
    .byIndex<CostRow>(
      "salesOrderCosts",
      "by_orgId_versionId",
      ofVersion(versionId),
    )
    .all(LIMITS.lines);

/** More than an order can have: every line with two, every delivery one. */
const MAX_QUESTIONS =
  2 * LIMITS.lines + LIMITS.deliveries + DELIVERY_LIMITS.sends + 4;
/** While an order is changed, the questions of its agreed version. */
export const OLD = "old:";
const allQuestions = (ctx: TenantFunctionContext, orderId: Id<"salesOrders">) =>
  ctx.tenantDb
    .byIndex<QuestionRow>("salesOrderQuestions", "by_orgId_orderId_key", [
      { field: "orderId", value: orderId },
    ])
    .all(2 * MAX_QUESTIONS);
export const readQuestions = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) =>
  (await allQuestions(ctx, orderId)).filter(({ key }) => !key.startsWith(OLD));
export const readOldQuestions = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) =>
  (await allQuestions(ctx, orderId)).filter(({ key }) => key.startsWith(OLD));

export interface OrderContent {
  readonly versionId: VersionId;
  readonly lines: readonly Line[];
  readonly deliveries: readonly Delivery[];
  readonly prices: readonly PriceRow[];
  readonly costs: readonly CostRow[];
  readonly sums: OrderSums;
  readonly drafts: readonly OrderDraft[];
}
export async function readOrderContent(
  ctx: TenantFunctionContext,
  versionId: VersionId,
): Promise<OrderContent> {
  const [{ lines, deliveries }, { prices, sums }, costs] = await Promise.all([
    readGoods(ctx, versionId),
    readMoney(ctx, versionId),
    readOrderCosts(ctx, versionId),
  ]);
  return {
    versionId,
    lines,
    deliveries,
    prices,
    costs,
    sums,
    drafts: lines.map((line): OrderDraft => {
      const price = prices.find((row) => row.line === line.no);
      const cost = costs.find((row) => row.line === line.no);
      return {
        no: line.no,
        kind: line.kind,
        productId: line.productId,
        text: line.text,
        unit: line.unit,
        quantity: line.quantity,
        deliveries: deliveries
          .filter((row) => row.line === line.no)
          .map(({ no, quantity, wantedOn, place, siteId, fromStock }) => ({
            no,
            quantity,
            wantedOn,
            place,
            siteId,
            fromStock,
          })),
        whenNeeded: line.whenNeeded,
        theirSatang: price?.theirSatang,
        known: price?.known,
        asksPrice: price?.asksPrice ?? false,
        cost: cost ? { eachE4: cost.eachE4, extras: cost.extras } : null,
      };
    }),
  };
}

/**
 * A product of this customer that is in use, in a warehouse this person may
 * work with. It needs no right to see buildings: the job is made there.
 */
export async function orderProduct(
  ctx: TenantFunctionContext,
  order: Pick<Order, "customerId">,
  productId: Id<"finishedGoodsProducts">,
) {
  const found = await productForJob(ctx, productId);
  return found?.product.customerId === order.customerId &&
    found.product.status === "ACTIVE" &&
    (await canAccessWarehouse(ctx, found.product.warehouseId))
    ? found
    : null;
}

/* ---------- what follows from it ---------- */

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
        lines: sums.quoted.amounts.map((amount) => ({ amount })),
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
      drafts.map(({ no, quantity, cost }) => {
        const price = alone.prices.get(no);
        return {
          quantity,
          eachSatang: price?.eachSatang ?? 0,
          discount: price?.discount,
          costSatang: cost && costOfQuantity(quantity, cost),
        };
      }),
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
  const { lines: _lines, ...money } = worked.money;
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

/* ---------- writing ---------- */

type Fields = Readonly<Record<string, unknown>>;
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

/** Make the rows of a table these ones, and leave alone what is the same. */
async function syncRows(
  ctx: TenantFunctionContext,
  table:
    | "salesOrderLines"
    | "salesOrderDeliveries"
    | "salesOrderPrices"
    | "salesOrderCosts"
    | "salesOrderSums",
  before: ReadonlyMap<number, { readonly _id: string }>,
  next: ReadonlyMap<number, Fields>,
) {
  for (const [key, { _id }] of before)
    if (!next.has(key)) await ctx.tenantDb.delete(table, _id);
  for (const [key, fields] of next) {
    const row = before.get(key) as (Fields & { _id: string }) | undefined;
    if (row === undefined) await ctx.tenantDb.insert(table, defined(fields));
    else if (
      Object.entries(fields).some(
        ([name, value]) => sorted(row[name]) !== sorted(value),
      )
    )
      await ctx.tenantDb.patch(table, row._id, fields);
  }
}
const byLine = <Row extends { readonly line: number }>(rows: readonly Row[]) =>
  new Map(rows.map((row) => [row.line, row]));
const byNo = <Row extends { readonly no: number }>(rows: readonly Row[]) =>
  new Map(rows.map((row) => [row.no, row]));

export const quantityOk = ({ units, scale }: Line["quantity"]) =>
  wholeNumber(scale, 0, LIMITS.quantityScale) &&
  wholeNumber(units, 1, LIMITS.quantityUnits);

const MAX_ITEMS = 3;
const MAX_ITEM_TEXT = 80;
/** The first line of what an item is. */
export const shortText = (text: string) =>
  text.split("\n")[0]!.trim().slice(0, MAX_ITEM_TEXT);

/** Questions that come up, change or go away, and the answers given now. */
async function writeQuestions(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  { compared, rows, given }: Judged,
  { now, actor }: Pick<OrderChange, "now" | "actor">,
  /** These go to their role at once. */
  askNow: ReadonlySet<string>,
  /** Taken back by somebody who answers it anew themselves. */
  reopenTo: "NEW" | "ASKED",
) {
  const by = { byUserId: actor, at: now };
  const stands: Pick<QuestionRow, "kind" | "state">[] = [];
  const known = new Map(rows.map((row) => [row.key, row]));
  for (const row of rows)
    if (!compared.questions.some(({ key }) => key === row.key))
      await ctx.tenantDb.delete("salesOrderQuestions", row._id);
  for (const question of compared.questions) {
    const row = known.get(question.key);
    const facts = questionFields(question);
    const same = row?.basis === question.basis;
    const answer = given.get(question.key);
    if (row && same && answer === undefined && !askNow.has(question.key)) {
      stands.push(row);
      continue;
    }
    const itself = asksItself(question.kind);
    // Who was asked is still asked when only the numbers changed. One that
    // asks itself is asked anew, by who changed them.
    const waits =
      row?.state === "ASKED" && row.kind === question.kind && !itself;
    const state =
      same && answer
        ? ("ANSWERED" as const)
        : same && answer === null && !itself
          ? reopenTo
          : same && row.state === "ANSWERED" && answer !== null
            ? row.state
            : waits || itself || askNow.has(question.key)
              ? ("ASKED" as const)
              : ("NEW" as const);
    const fields = {
      ...facts,
      state,
      asked: state === "ASKED" ? (waits ? row.asked : by) : row?.asked,
      answer:
        state !== "ANSWERED"
          ? undefined
          : answer
            ? ({ ...defined(answer), ...by } as QuestionRow["answer"])
            : row?.answer,
      // Asking alone is not in the way of an answer.
      revision: (row?.revision ?? 0) + Number(!same || answer !== undefined),
      updatedByUserId: actor,
    };
    if (row) await ctx.tenantDb.patch("salesOrderQuestions", row._id, fields);
    else
      await ctx.tenantDb.insert("salesOrderQuestions", {
        orderId,
        ...defined(fields),
      });
    stands.push({ kind: question.kind, state });
  }
  return stands;
}
type Fact =
  "price" | "discount" | "day" | "reason" | "credit" | "replaced" | "send";
type Facts = { readonly [Key in Fact]?: QuestionRow[Key] | undefined };
/** What a question is about, as it is kept and told (`questionFacts`). */
export const factsOf = ({
  price,
  discount,
  day,
  reason,
  credit,
  replaced,
  send,
}: Facts): Facts => ({
  price,
  discount,
  day,
  reason,
  credit,
  replaced,
  send,
});
const questionFields = (question: Question) => ({
  key: question.key,
  kind: question.kind,
  line: question.line,
  basis: question.basis,
  ...factsOf({ ...question, price: question.price && defined(question.price) }),
});

/**
 * Save an order as it was judged, on `before` or as a new version. Answers the
 * parts of the order's own row that follow from it.
 */
export async function writeOrder(
  ctx: TenantFunctionContext,
  {
    orderId,
    versionId,
    before,
    judged,
    change,
    askNow = new Set(),
    reopenTo = "NEW",
  }: {
    readonly orderId: Id<"salesOrders">;
    readonly versionId: VersionId;
    readonly before: OrderContent | null;
    readonly judged: Judged;
    readonly change: Pick<OrderChange, "now" | "actor">;
    readonly askNow?: ReadonlySet<string>;
    readonly reopenTo?: "NEW" | "ASKED";
  },
) {
  const { drafts, compared, sums, money, asksDays } = judged;
  const owner = { orderId, versionId };
  await syncRows(
    ctx,
    "salesOrderLines",
    byNo(before?.lines ?? []),
    new Map(
      drafts.map((draft, position) => {
        const make = compared.makes.get(draft.no);
        return [
          draft.no,
          {
            ...owner,
            no: draft.no,
            position,
            kind: draft.kind,
            productId: draft.productId,
            text: draft.text,
            unit: draft.unit,
            quantity: draft.quantity,
            make: make ? defined(make) : undefined,
            whenNeeded: draft.whenNeeded,
          },
        ];
      }),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderDeliveries",
    byNo(before?.deliveries ?? []),
    new Map(
      drafts.flatMap(({ no: line, deliveries }) =>
        deliveries.map((delivery) => [
          delivery.no,
          {
            ...owner,
            line,
            no: delivery.no,
            quantity: delivery.quantity,
            wantedOn: delivery.wantedOn,
            on: compared.days.get(delivery.no),
            place: delivery.place,
            siteId: delivery.siteId,
            fromStock: delivery.fromStock,
          },
        ]),
      ),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderPrices",
    byLine(before?.prices ?? []),
    new Map(
      drafts.map(({ no: line, theirSatang, known, asksPrice }) => {
        const price = compared.prices.get(line);
        const made = price ? compared.made.get(line) : undefined;
        return [
          line,
          {
            ...owner,
            line,
            theirSatang,
            known,
            asksPrice,
            price: price ? defined(price) : undefined,
            by: made?.by,
            madeFor: made?.quantity,
          },
        ];
      }),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderCosts",
    byLine(before?.costs ?? []),
    new Map(
      drafts.flatMap(({ no: line, cost }) =>
        cost ? [[line, { ...owner, line, ...cost }] as const] : [],
      ),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderSums",
    new Map(before ? [[0, before.sums]] : []),
    new Map([
      [
        0,
        {
          ...owner,
          said: sums.said,
          quoted: sums.quoted,
          discount: compared.discount,
          discountWas: sums.discountWas,
          terms: sums.terms,
          depositBps: compared.depositBps,
          money,
        },
      ],
    ]),
  );
  const questions = await writeQuestions(
    ctx,
    orderId,
    judged,
    change,
    askNow,
    reopenTo,
  );
  const counts = new Map<OrderStep, number>();
  for (const { kind, state } of questions) {
    if (state === "ANSWERED") continue;
    const step = state === "NEW" ? "CONTACT" : QUESTIONS[kind].step;
    counts.set(step, (counts.get(step) ?? 0) + 1);
  }
  return {
    waitsFor: orderWaitsFor(questions),
    row: {
      asksDays,
      items: drafts.slice(0, MAX_ITEMS).map(({ text, unit, quantity }) => ({
        text: shortText(text),
        unit,
        quantity,
      })),
      moreItems: Math.max(0, drafts.length - MAX_ITEMS),
      open: [...counts].map(([step, count]) => ({ step, count })),
      asksLowPrice:
        compared.open.some(({ key }) => key === LOW_PRICE_KEY) || undefined,
    },
  };
}
