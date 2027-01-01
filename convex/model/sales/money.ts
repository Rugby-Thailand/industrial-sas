/**
 * The money of a quotation, in whole numbers only.
 *
 * Prices and totals are whole satang. A cost for one piece keeps four
 * decimals of a baht, held as a whole number of ten-thousandths (`E4`:
 * 3.4440 baht is 34440). A quantity carries its own decimals. Everything
 * rounds half up, once, where an amount becomes satang. The screens use the
 * same functions, so what somebody sees while typing is what the server saves.
 */
import type { Decimal } from "../procurement/money";

export const VAT_BPS = 700;
/** 100% in hundredths of a percent, the unit of every rate here. */
export const WHOLE_BPS = 10_000;
/** Ten-thousandths of a baht in one satang. */
const E4_PER_SATANG = 100n;
/** The largest amount one quotation may reach: ten billion baht. */
const MAX_SATANG = 1_000_000_000_000n;

/** An amount in satang, or a share in hundredths of a percent. */
export type WholeDiscount =
  | { readonly kind: "PERCENT"; readonly value: number }
  | { readonly kind: "AMOUNT"; readonly value: number };
/** `EACH` is what the customer pays for one, below the list price. */
export type LineDiscount =
  WholeDiscount | { readonly kind: "EACH"; readonly value: number };

export interface ExtraCost {
  readonly name: string;
  readonly amountE4: number;
  readonly per: "ONCE" | "EACH";
}
/** What one quantity of a line costs; `null` is not known. */
export interface QuantityCost {
  readonly eachE4: number | null;
  readonly extras: readonly ExtraCost[];
}

export interface PricedLine {
  readonly quantity: Decimal;
  readonly eachSatang: number;
  readonly discount?: LineDiscount | undefined;
  /** For the whole quantity; `null` is a line without a known cost. */
  readonly costSatang: number | null;
}

/** Half up, for a value that is not negative. */
const divide = (value: bigint, by: bigint) => (value * 2n + by) / (by * 2n);
const divideUp = (value: bigint, by: bigint) => (value + by - 1n) / by;
const scaleOf = (quantity: Decimal) => 10n ** BigInt(quantity.scale);
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);

/** quantity × price each. */
const amount = (quantity: Decimal, eachSatang: number) =>
  divide(BigInt(quantity.units) * BigInt(eachSatang), scaleOf(quantity));

const share = (value: bigint, bps: number) =>
  divide(value * BigInt(bps), BigInt(WHOLE_BPS));

/** A discount never makes an amount negative. */
const wholeOff = (goods: bigint, discount: WholeDiscount | undefined) =>
  discount === undefined
    ? 0n
    : smaller(
        goods,
        discount.kind === "PERCENT"
          ? share(goods, discount.value)
          : BigInt(discount.value),
      );

function lineOff(
  quantity: Decimal,
  goods: bigint,
  discount: LineDiscount | undefined,
) {
  if (discount?.kind !== "EACH") return wholeOff(goods, discount);
  const pays = amount(quantity, discount.value);
  return pays < goods ? goods - pays : 0n;
}

/** Whether anything is known about what this quantity costs. */
export const costKnown = ({ eachE4, extras }: QuantityCost) =>
  eachE4 !== null || extras.length > 0;

/** The cost of the whole quantity, times ten-thousandths and its decimals. */
const exactCost = (quantity: Decimal, { eachE4, extras }: QuantityCost) => {
  const units = BigInt(quantity.units);
  return extras.reduce(
    (total, extra) =>
      total +
      BigInt(extra.amountE4) *
        (extra.per === "EACH" ? units : scaleOf(quantity)),
    units * BigInt(eachE4 ?? 0),
  );
};

/** The cost of the whole quantity in satang; `null` when nothing is known. */
export function costOfQuantity(
  quantity: Decimal,
  cost: QuantityCost,
): number | null {
  if (!costKnown(cost)) return null;
  return Number(
    divide(exactCost(quantity, cost), E4_PER_SATANG * scaleOf(quantity)),
  );
}

/** One quantity as the sums take it. Without a price it counts as nothing. */
export const pricedLine = (
  quantity: Decimal,
  price:
    | {
        readonly eachSatang?: number | undefined;
        readonly discount?: LineDiscount | undefined;
      }
    | null
    | undefined,
  cost?: QuantityCost | null,
): PricedLine => ({
  quantity,
  eachSatang: price?.eachSatang ?? 0,
  discount: price?.discount,
  costSatang: cost ? costOfQuantity(quantity, cost) : null,
});

/**
 * The lowest list price in whole satang that keeps `marginBps` of the price
 * as profit, also of somebody who pays early for `earlyBps` less. With the
 * organization's limit this is the lowest price allowed.
 */
export function priceForMargin(
  quantity: Decimal,
  cost: QuantityCost,
  marginBps: number,
  earlyBps = 0,
): number | null {
  if (!costKnown(cost) || quantity.units === 0) return null;
  if (marginBps >= WHOLE_BPS || earlyBps >= WHOLE_BPS) return null;
  return Number(
    divideUp(
      exactCost(quantity, cost) * BigInt(WHOLE_BPS) * BigInt(WHOLE_BPS),
      BigInt(quantity.units) *
        E4_PER_SATANG *
        BigInt(WHOLE_BPS - marginBps) *
        BigInt(WHOLE_BPS - earlyBps),
    ),
  );
}

/** `part` of `whole` in hundredths of a percent, half away from zero. */
export function shareBps(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  const size = divide(
    BigInt(Math.abs(part)) * BigInt(WHOLE_BPS),
    BigInt(whole),
  );
  return part < 0 ? -Number(size) : Number(size);
}

/** What is on the paper. */
export interface QuotationMoney {
  readonly lines: readonly {
    readonly goodsSatang: number;
    readonly offSatang: number;
    readonly netSatang: number;
  }[];
  /** Before any discount. */
  readonly goodsSatang: number;
  /** After the line discounts. */
  readonly subtotalSatang: number;
  readonly offSatang: number;
  /** After every discount, before VAT. */
  readonly netSatang: number;
  readonly vatSatang: number;
  readonly totalSatang: number;
  readonly depositSatang: number;
}
/** The sums alone, as a version keeps them. */
export const withoutLines = ({ lines: _lines, ...sums }: QuotationMoney) =>
  sums;
/** What Customer contact and Cost maker never get. */
export interface QuotationProfit {
  readonly costSatang: number;
  /** The lines with a known cost, after every discount. */
  readonly baseSatang: number;
  readonly profitSatang: number;
  /** Profit of the price; `null` when there is no price to compare with. */
  readonly marginBps: number | null;
  /** The only part that counts the discount for paying early. */
  readonly under: boolean;
  /** Lines that count in the total and not in the profit. */
  readonly linesWithoutCost: number;
}

/**
 * The whole quotation. A line without a cost counts in the total, not in the
 * profit. `null` when an amount is larger than a quotation may be.
 */
export function quotationMoney(
  lines: readonly PricedLine[],
  options: {
    readonly discount?: WholeDiscount | undefined;
    readonly depositBps?: number | undefined;
    /** Off for paying early. Most customers take it, so the limit counts it. */
    readonly earlyBps?: number | undefined;
    readonly limitBps: number;
  },
): { readonly money: QuotationMoney; readonly profit: QuotationProfit } | null {
  const worked = lines.map((line) => {
    const goods = amount(line.quantity, line.eachSatang);
    const off = lineOff(line.quantity, goods, line.discount);
    return { goods, off, net: goods - off, cost: line.costSatang };
  });
  const goods = worked.reduce((total, line) => total + line.goods, 0n);
  const cost = worked.reduce(
    (total, line) => total + BigInt(line.cost ?? 0),
    0n,
  );
  if (goods > MAX_SATANG || cost > MAX_SATANG) return null;

  const subtotal = worked.reduce((total, line) => total + line.net, 0n);
  const off = wholeOff(subtotal, options.discount);
  const net = subtotal - off;
  const vat = share(net, VAT_BPS);
  const total = net + vat;

  // The whole discount counts for each line by its part of the subtotal. The
  // limit is compared before rounding: 12.00% is allowed and 11.999% is not.
  const known = worked.reduce(
    (sum, line) => (line.cost === null ? sum : sum + line.net),
    0n,
  );
  const base = subtotal === 0n ? 0n : divide(known * net, subtotal);
  const whole = BigInt(WHOLE_BPS);
  const exactBase = known * net * (whole - BigInt(options.earlyBps ?? 0));
  const kept = (exactBase - cost * subtotal * whole) * whole;
  const under =
    cost > 0n &&
    (exactBase === 0n || kept < exactBase * BigInt(options.limitBps));
  const profit = Number(base - cost);

  return {
    money: {
      lines: worked.map((line) => ({
        goodsSatang: Number(line.goods),
        offSatang: Number(line.off),
        netSatang: Number(line.net),
      })),
      goodsSatang: Number(goods),
      subtotalSatang: Number(subtotal),
      offSatang: Number(off),
      netSatang: Number(net),
      vatSatang: Number(vat),
      totalSatang: Number(total),
      depositSatang: Number(share(total, options.depositBps ?? 0)),
    },
    profit: {
      costSatang: Number(cost),
      baseSatang: Number(base),
      profitSatang: profit,
      marginBps: shareBps(profit, Number(base)),
      under,
      linesWithoutCost: worked.filter((line) => line.cost === null).length,
    },
  };
}

/** A line with every quantity its price is offered for. */
export interface OfferedLine {
  /** The one that counts in the total. */
  readonly chosen: PricedLine;
  readonly others: readonly PricedLine[];
}
/**
 * The same, and also under the limit when it is for any other quantity on the
 * paper: the customer may take each of them at its price. Of every line counts
 * the one that leaves the least. A percentage off counts for any quantity;
 * another discount was given for the chosen ones alone.
 */
export function offeredMoney(
  lines: readonly OfferedLine[],
  options: Parameters<typeof quotationMoney>[1],
): ReturnType<typeof quotationMoney> {
  const sums = quotationMoney(
    lines.map(({ chosen }) => chosen),
    options,
  );
  if (!sums || sums.profit.under) return sums;
  const whole = BigInt(WHOLE_BPS);
  const { discount, earlyBps = 0, limitBps } = options;
  const paid =
    (whole - BigInt(discount?.kind === "PERCENT" ? discount.value : 0)) *
    (whole - BigInt(earlyBps)) *
    (whole - BigInt(limitBps));
  /** What is left of a line above the limit. */
  const leaves = (line: PricedLine) => {
    const goods = amount(line.quantity, line.eachSatang);
    const net = goods - lineOff(line.quantity, goods, line.discount);
    return net * paid - BigInt(line.costSatang ?? 0) * whole ** 3n;
  };
  const worst = lines.map(({ chosen, others }) =>
    others
      .filter(({ costSatang }) => costSatang !== null)
      .map((line) =>
        line.discount?.kind === "PERCENT"
          ? line
          : { ...line, discount: undefined },
      )
      .reduce((a, b) => (leaves(b) < leaves(a) ? b : a), chosen),
  );
  const least = quotationMoney(worst, {
    ...options,
    discount: discount?.kind === "PERCENT" ? discount : undefined,
  });
  if (!least) return null;
  return least.profit.under
    ? { ...sums, profit: { ...sums.profit, under: true } }
    : sums;
}
