/**
 * What a customer paid before: the prices we sent them in quotations and
 * agreed in orders. A price comes with its cost, which only the caller's
 * cost table keeps: nothing here is an answer to anybody.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { QuantityCost } from "../model/sales/money";
import {
  amountOf,
  discountFits,
  ORDER_LIMITS as LIMITS,
  samePrice,
  type KnownPrice,
} from "../model/sales/orders";
import { defined } from "./common";
import { readCosts, readLines, type Line as QuotedLine } from "./content";
import type { OrderContent } from "./ordersContent";
import type { Order } from "./ordersShared";
import type { Quotation, Version } from "./shared";

/** So many of the last quotations and of the last orders count. */
const MAX_BEFORE = 20;
/** So many are looked at for them, as most of these may not count. */
const MAX_LOOKED_AT = 100;
/** In its first version nothing of it went out before these are over. */
const NOT_SENT: ReadonlySet<Quotation["status"]> = new Set([
  "REQUEST",
  "COSTING",
  "QUESTION",
  "PRICING",
  "TO_APPROVE",
  "READY",
]);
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
    readonly known: Omit<KnownPrice, "chosen"> & {
      readonly by?: Id<"users"> | undefined;
    };
    readonly cost: () => Promise<QuantityCost | null>;
  };
}

const plain = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export const sameWords = (one: string, other: string) =>
  plain(one) === plain(other);
/** One of our products, or the same words. A price is for one unit. */
export const sameItem = (one: Item, other: Item) =>
  plain(one.unit) === plain(other.unit) &&
  (one.productId !== undefined && other.productId !== undefined
    ? one.productId === other.productId
    : sameWords(one.text, other.text));
/** The same for one item alone: another product, word or unit is another. */
export const itemKey = ({ productId, text, unit }: Item): string[] => [
  productId ?? plain(text),
  plain(unit),
];
export const discountLine = (line: OrderContent["drafts"][number]) => ({
  item: itemKey(line),
  amount: amountOf(line.quantity),
});
/** What an item of an order is: the Planner may have said the product. */
export const itemOf = ({
  make,
  productId,
  text,
  unit,
}: Pick<
  Doc<"salesOrderLines">,
  "make" | "productId" | "text" | "unit"
>): Item => ({ productId: make?.productId ?? productId, text, unit });

function quotedItem(
  line: QuotedLine,
  {
    number,
    at,
    quoted,
    expired,
    by,
    costs,
  }: {
    readonly number: string;
    readonly at: number;
    readonly quoted: boolean;
    readonly expired: boolean;
    /** Who made the prices of that version. */
    readonly by: Id<"users"> | undefined;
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
      const fits = discountFits(
        discount,
        tier.index === chosen && tier.amount === amount,
      );
      return {
        known: {
          eachSatang: tier.eachSatang!,
          ...(fits && discount ? { discount } : {}),
          quantity: { units, scale },
          from: { kind: "QUOTATION", number },
          quoted,
          ask: expired || !fits,
          by,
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
 * The price of an item with the number it was made for, and who made it. When
 * the rest of an order is closed fewer are left, and a discount in baht is
 * only a part of the one that was given: here it is that one, with its number.
 * An old row does not say the number: then it is the one of the item.
 */
export const madeFor = (
  quantity: Doc<"salesOrderLines">["quantity"],
  {
    price,
    known,
    madeFor: number,
    by,
  }: Pick<Doc<"salesOrderPrices">, "known" | "madeFor" | "by"> & {
    readonly price: NonNullable<Doc<"salesOrderPrices">["price"]>;
  },
) => {
  const was = known?.discount;
  return was === undefined ||
    discountFits(price.discount, false) ||
    price.discount?.kind !== was.kind
    ? { ...price, quantity: number ?? quantity, by }
    : { ...price, discount: was, quantity: known!.quantity, by };
};

/**
 * What is agreed in a running order, for a change of it. A discount in baht
 * was given for one number, and fewer have their part of it when the rest was
 * closed. For a number that is neither, the price is asked again. An item that
 * still has the price of `quoted`, the order's quotation, gets for another
 * number what that says, as in a new order.
 */
export const agreedItems = (
  number: string,
  { drafts, lines, prices }: OrderContent,
  quoted: readonly (Sold & { readonly no: number })[],
): (Sold & { readonly no: number })[] =>
  drafts.flatMap((draft) => {
    const row = prices.find(({ line }) => line === draft.no);
    if (row?.price === undefined) return [];
    const made = madeFor(draft.quantity, { ...row, price: row.price });
    const { eachSatang, discount, quantity, by } = made;
    const item = itemOf(lines.find(({ no }) => no === draft.no)!);
    const offer = quoted.find((one) => {
      const { known } = one.priceFor(amountOf(quantity));
      return (
        one.no === draft.no &&
        sameItem(one, item) &&
        samePrice(known, made) &&
        // Said again for another number, it is no price of the quotation.
        amountOf(known.quantity) === amountOf(quantity)
      );
    });
    return [
      {
        no: draft.no,
        ...item,
        kind: draft.kind,
        at: 0,
        amount: amountOf(draft.quantity),
        priceFor: (amount) => {
          const isAgreed = amount === amountOf(draft.quantity);
          if (offer && !isAgreed) return offer.priceFor(amount);
          const fits = discountFits(
            discount,
            isAgreed || amount === amountOf(quantity),
          );
          return {
            known: {
              eachSatang,
              ...(fits && discount ? { discount } : {}),
              quantity,
              from: { kind: "ORDER", number },
              quoted: true,
              ask: !fits,
              by,
              agreed: isAgreed ? true : undefined,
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
): Promise<(Sold & { readonly no: number })[]> {
  const [lines, version] = await Promise.all([
    readLines(ctx, versionId),
    ctx.tenantDb.getX<Version>("salesQuotationVersions", versionId),
  ]);
  const costs = once(() => readCosts(ctx, versionId));
  return lines.flatMap((line, index) => {
    const item = quotedItem(line, {
      number,
      at: 0,
      quoted: true,
      expired: false,
      by: version.readyBy,
      costs,
    });
    return item ? [{ ...item, no: index + 1 }] : [];
  });
}

/** Not a price they said no to, and not one that never went out. */
const mayCount = ({ status, versionNo }: Quotation) =>
  status !== "LOST" &&
  status !== "DROPPED" &&
  (versionNo > 1 || !NOT_SENT.has(status));
async function lastSent(ctx: TenantFunctionContext, quotation: Quotation) {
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
      .take(MAX_LOOKED_AT, "desc"),
    tenantDb
      .byIndex<Order>(
        "salesOrders",
        "by_orgId_customerId_updatedAt",
        ofCustomer,
      )
      .take(MAX_LOOKED_AT, "desc"),
  ]);
  const offered = quotations
    .filter(mayCount)
    .slice(0, MAX_BEFORE)
    .map(async (quotation) => {
      const version = await lastSent(ctx, quotation);
      if (version === undefined) return [];
      const costs = once(() => readCosts(ctx, version._id));
      return (await readLines(ctx, version._id)).map((line) =>
        quotedItem(line, {
          number: quotation.number,
          at: version.sentAt!,
          quoted: false,
          expired: (version.terms.validUntil ?? today) < today,
          by: version.readyBy,
          costs,
        }),
      );
    });
  const ordered = orders
    .filter(
      ({ _id, status }) =>
        (status === "RUNNING" || status === "CLOSED") && _id !== except,
    )
    .slice(0, MAX_BEFORE)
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
    const row = prices.find((one) => one.line === line.no);
    if (row?.price === undefined) return [];
    const { eachSatang, discount, quantity, by } = madeFor(line.quantity, {
      ...row,
      price: row.price,
    });
    return [
      {
        ...itemOf(line),
        kind: line.kind,
        at: version?.confirmed?.at ?? 0,
        amount: amountOf(line.quantity),
        priceFor: (amount) => {
          const fits = discountFits(discount, amount === amountOf(quantity));
          return {
            known: {
              eachSatang,
              ...(fits && discount ? { discount } : {}),
              quantity,
              from: { kind: "ORDER", number },
              quoted: false,
              ask: !fits,
              by,
            },
            cost: async () => {
              const cost = (await costs()).find((one) => one.line === line.no);
              return cost ? { eachE4: cost.eachE4, extras: cost.extras } : null;
            },
          };
        },
      },
    ];
  });
}
