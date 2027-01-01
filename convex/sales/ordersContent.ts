/**
 * What is on one version of an order, as it is kept. What follows from it is
 * worked out in `ordersJudge.ts` and saved in `ordersWrite.ts`. Registers no
 * functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { DELIVERY_LIMITS } from "../model/sales/deliveries";
import { type QuantityCost } from "../model/sales/money";
import { ORDER_LIMITS as LIMITS } from "../model/sales/orders";
import { productForJob } from "../stock";
import { wholeNumber } from "./common";
import type { Order } from "./ordersShared";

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

/* ---------- small things ---------- */

export const quantityOk = ({ units, scale }: Line["quantity"]) =>
  wholeNumber(scale, 0, LIMITS.quantityScale) &&
  wholeNumber(units, 1, LIMITS.quantityUnits);

const MAX_ITEM_TEXT = 80;
/** The first line of what an item is. */
export const shortText = (text: string) =>
  text.split("\n")[0]!.trim().slice(0, MAX_ITEM_TEXT);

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

/** What the stock knows an item as: what the Planner chose goes first. */
export const productOf = (
  line:
    | {
        readonly make?: Doc<"salesOrderLines">["make"] | undefined;
        readonly productId?: Id<"finishedGoodsProducts"> | undefined;
      }
    | undefined,
) => line?.make?.productId ?? line?.productId;
