/**
 * What a customer paid before: the prices we sent them in quotations and
 * agreed in orders. A price comes with its cost, which only the caller's
 * cost table keeps: nothing here is an answer to anybody.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  paysEach,
  type KnownPrice,
} from "../model/sales/orders";
import type { QuantityCost } from "../model/sales/money";
import { readCosts, readLines, type Line as QuotedLine } from "./content";
import type { OrderContent } from "./ordersContent";
import type { Order } from "./ordersShared";
import { defined, type Quotation, type Version } from "./shared";

/** So many of the last quotations and of the last orders are looked at. */
const MAX_BEFORE = 20;
/** A version that was not sent may stand on top of the one that was. */
const MAX_VERSIONS = 5;

/** An item, as far as two of them are the same. */
export interface Item {
  readonly productId?: Id<"finishedGoodsProducts"> | undefined;
  readonly text: string;
  readonly unit: string;
}
export interface Sold extends Item {
  readonly kind: "PRODUCT" | "TEXT";
  readonly at: number;
  /** The number it was last sold in. */
  readonly amount: number;
  /** The price for so many, and what one costs then. */
  readonly priceFor: (amount: number) => {
    readonly known: KnownPrice;
    readonly cost: () => Promise<QuantityCost | null>;
  };
}

const plain = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
/** One of our products, or the same words. A price is for one unit. */
export const sameItem = (one: Item, other: Item) =>
  plain(one.unit) === plain(other.unit) &&
  (one.productId !== undefined && other.productId !== undefined
    ? one.productId === other.productId
    : plain(one.text) === plain(other.text));

function quotedItem(
  line: QuotedLine,
  {
    number,
    at,
    quoted,
    expired,
    costs,
  }: {
    readonly number: string;
    readonly at: number;
    readonly quoted: boolean;
    readonly expired: boolean;
    readonly costs: () => ReturnType<typeof readCosts>;
  },
): Sold | null {
  const { quantities, chosen, discount } = line;
  if (quantities[chosen]?.eachSatang === undefined) return null;
  const tiers = quantities
    .map((quantity, index) => ({
      index,
      quantity,
      amount: amountOf(quantity),
      eachSatang: quantity.eachSatang,
    }))
    .filter(({ eachSatang }) => eachSatang !== undefined)
    .sort((a, b) => a.amount - b.amount);
  return {
    ...defined({ productId: line.productId }),
    kind: line.kind,
    text: line.text,
    unit: line.unit,
    at,
    amount: amountOf(quantities[chosen]),
    priceFor: (amount) => {
      // The price of the largest number they reach, else of the smallest.
      const tier =
        tiers.filter((one) => one.amount <= amount).at(-1) ?? tiers[0]!;
      const { units, scale } = tier.quantity;
      // An amount off, or a price after it, was given for the chosen number.
      const fits =
        discount === undefined ||
        discount.kind === "PERCENT" ||
        (tier.index === chosen && tier.amount === amount);
      const price = { eachSatang: tier.eachSatang!, discount };
      return {
        known: {
          ...defined(
            quoted || !fits
              ? {
                  eachSatang: price.eachSatang,
                  discount: fits ? discount : undefined,
                }
              : { eachSatang: paysEach(price, amount) },
          ),
          quantity: { units, scale },
          from: { kind: "QUOTATION", number },
          quoted,
          ask: expired || !fits,
        },
        cost: async () => {
          const cost = (await costs()).get(line._id);
          return cost
            ? { eachE4: cost.eachE4[tier.index] ?? null, extras: cost.extras }
            : null;
        },
      };
    },
  };
}

function once<T>(read: () => Promise<T>) {
  let value: Promise<T> | undefined;
  return () => (value ??= read());
}

/**
 * What is agreed in a running order, for a change of it. A discount in baht
 * was given for one number, so for another one the price is asked again.
 */
export const agreedItems = (
  number: string,
  { drafts, prices }: OrderContent,
): (Sold & { readonly no: number })[] =>
  drafts.flatMap((draft) => {
    const price = prices.find(({ line }) => line === draft.no)?.price;
    if (price === undefined) return [];
    const { eachSatang, discount } = price;
    return [
      {
        no: draft.no,
        ...defined({ productId: draft.productId }),
        kind: draft.kind,
        text: draft.text,
        unit: draft.unit,
        at: 0,
        amount: amountOf(draft.quantity),
        priceFor: (amount) => {
          const fits =
            discount === undefined ||
            discount.kind === "PERCENT" ||
            amount === amountOf(draft.quantity);
          return {
            known: {
              eachSatang,
              ...(fits && discount ? { discount } : {}),
              quantity: draft.quantity,
              from: { kind: "ORDER", number },
              quoted: true,
              ask: !fits,
            },
            cost: () => Promise.resolve(draft.cost),
          };
        },
      },
    ];
  });

/** What is in the quotation an order was made from. */
export async function quotedItems(
  ctx: TenantFunctionContext,
  { versionId, number }: NonNullable<Order["quotation"]>,
): Promise<Sold[]> {
  const lines = await readLines(ctx, versionId);
  const costs = once(() => readCosts(ctx, versionId));
  return lines.flatMap(
    (line) =>
      quotedItem(line, {
        number,
        at: 0,
        quoted: true,
        expired: false,
        costs,
      }) ?? [],
  );
}

/** Not a price they said no to, and not one that never went out. */
async function lastSent(ctx: TenantFunctionContext, quotation: Quotation) {
  if (quotation.status === "LOST" || quotation.status === "DROPPED")
    return undefined;
  const versions = await ctx.tenantDb
    .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
      { field: "quotationId", value: quotation._id },
    ])
    .take(MAX_VERSIONS, "desc");
  return versions.find(({ sentAt }) => sentAt !== undefined);
}

/**
 * What this customer bought or was offered, the newest first and each item
 * once. A price that ran out by `today` has to be said again.
 */
export async function soldBefore(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  { today, except }: { readonly today: string; readonly except?: string },
): Promise<Sold[]> {
  const { tenantDb } = ctx;
  const ofCustomer = [{ field: "customerId", value: customerId }];
  const [quotations, orders] = await Promise.all([
    tenantDb
      .byIndex<Quotation>(
        "salesQuotations",
        "by_orgId_customerId_updatedAt",
        ofCustomer,
      )
      .take(MAX_BEFORE, "desc"),
    tenantDb
      .byIndex<Order>(
        "salesOrders",
        "by_orgId_customerId_updatedAt",
        ofCustomer,
      )
      .take(MAX_BEFORE, "desc"),
  ]);
  const offered = quotations.map(async (quotation) => {
    const version = await lastSent(ctx, quotation);
    if (version === undefined) return [];
    const costs = once(() => readCosts(ctx, version._id));
    return (await readLines(ctx, version._id)).map((line) =>
      quotedItem(line, {
        number: quotation.number,
        at: version.sentAt!,
        quoted: false,
        expired: (version.terms.validUntil ?? today) < today,
        costs,
      }),
    );
  });
  const ordered = orders
    .filter(
      ({ _id, status }) =>
        (status === "RUNNING" || status === "CLOSED") && _id !== except,
    )
    .map((order) => orderedItems(ctx, order));
  const all = (await Promise.all([...offered, ...ordered]))
    .flat()
    .filter((item) => item !== null)
    .sort((a, b) => b.at - a.at);
  return all.filter(
    (item, index) => all.findIndex((other) => sameItem(other, item)) === index,
  );
}

async function orderedItems(
  ctx: TenantFunctionContext,
  { versionId, number }: Order,
): Promise<Sold[]> {
  if (versionId === undefined) return [];
  const { tenantDb } = ctx;
  const ofVersion = [{ field: "versionId", value: versionId }];
  const [version, lines, prices] = await Promise.all([
    tenantDb.get<Doc<"salesOrderVersions">>("salesOrderVersions", versionId),
    tenantDb
      .byIndex<Doc<"salesOrderLines">>(
        "salesOrderLines",
        "by_orgId_versionId_position",
        ofVersion,
      )
      .all(LIMITS.lines),
    tenantDb
      .byIndex<Doc<"salesOrderPrices">>(
        "salesOrderPrices",
        "by_orgId_versionId",
        ofVersion,
      )
      .all(LIMITS.lines),
  ]);
  const costs = once(() =>
    tenantDb
      .byIndex<Doc<"salesOrderCosts">>(
        "salesOrderCosts",
        "by_orgId_versionId",
        [...ofVersion],
      )
      .all(LIMITS.lines),
  );
  return lines.flatMap((line): Sold[] => {
    const price = prices.find((one) => one.line === line.no)?.price;
    if (price === undefined) return [];
    const amount = amountOf(line.quantity);
    return [
      {
        ...defined({ productId: line.make?.productId ?? line.productId }),
        kind: line.kind,
        text: line.text,
        unit: line.unit,
        at: version?.confirmed?.at ?? 0,
        amount,
        priceFor: () => ({
          known: {
            eachSatang: paysEach(price, amount),
            quantity: line.quantity,
            from: { kind: "ORDER", number },
            quoted: false,
            ask: false,
          },
          cost: async () => {
            const cost = (await costs()).find((one) => one.line === line.no);
            return cost ? { eachE4: cost.eachE4, extras: cost.extras } : null;
          },
        }),
      },
    ];
  });
}
