/**
 * One line while its price is set. Every number may be typed: what the
 * customer pays, the profit, a share, a discount. Each gives the others, and
 * what is worked out is what the server saves (`quotationMoney`).
 */
import type { Decimal } from "../../../convex/model/procurement/money";
import {
  costOfQuantity,
  priceForMargin,
  quotationMoney,
  shareBps,
  WHOLE_BPS,
  type ExtraCost,
  type LineDiscount,
} from "../../../convex/model/sales/money";
import { paysForOne } from "../../../convex/model/sales/paysEach";
import { QUOTATION_LIMITS } from "../../../convex/model/sales/quotations";

/** Proposed for a line with a cost, until somebody types a price. */
export const FIRST_MARGIN_BPS = 1_800;

export interface LineCostDraft {
  readonly eachE4: readonly (number | null)[];
  readonly extras: readonly ExtraCost[];
}
export interface PricedQuantity extends Decimal {
  readonly eachSatang: number | null;
}
export interface PriceLine {
  readonly lineId?: string | undefined;
  readonly kind: "PRODUCT" | "TEXT";
  readonly productId?: string | undefined;
  readonly text: string;
  readonly unit: string;
  readonly addedBy: "COST" | "PRICE";
  readonly quantities: readonly PricedQuantity[];
  /** The place of the quantity that counts in the total. */
  readonly chosen: number;
  readonly discount?: LineDiscount | undefined;
  readonly cost: LineCostDraft | null;
}

export type Problem =
  | "ABOVE_ZERO"
  | "ZERO_OR_MORE"
  | "TOO_MUCH"
  | "PRICE_TOO_HIGH"
  | "DISCOUNT_TOO_LARGE"
  | "NO_PRICE"
  | "UNDER_WHOLE"
  | "NOT_A_NUMBER"
  | "QUANTITY_TWICE";
export type Typed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: Problem };
const typed = <T>(value: T): Typed<T> => ({ ok: true, value });
const wrong = (problem: Problem) => ({ ok: false, problem }) as const;

export const chosenQuantity = (line: PriceLine): PricedQuantity =>
  line.quantities[line.chosen] ?? line.quantities[0]!;

const costAt = (line: PriceLine, index: number) =>
  line.cost && {
    eachE4: line.cost.eachE4[index] ?? null,
    extras: line.cost.extras,
  };

/** What the sums need of a line, for one of its quantities. */
export function pricedLine(line: PriceLine, index = line.chosen) {
  const quantity = line.quantities[index]!;
  const cost = costAt(line, index);
  return {
    quantity,
    eachSatang: quantity.eachSatang ?? 0,
    discount: line.discount,
    costSatang: cost && costOfQuantity(quantity, cost),
  };
}

/** The places of the other quantities that have a price. */
export const otherQuantities = (line: PriceLine) =>
  line.quantities.flatMap(({ eachSatang }, index) =>
    index === line.chosen || eachSatang === null ? [] : [index],
  );
/**
 * The line as it is offered for one of its quantities. Only a percentage off
 * counts for another than the chosen one.
 */
export const offeredFor = (line: PriceLine, index: number): PriceLine =>
  index === line.chosen || line.discount?.kind === "PERCENT"
    ? { ...line, chosen: index }
    : { ...line, chosen: index, discount: undefined };

export interface LineSums {
  readonly goodsSatang: number;
  readonly offSatang: number;
  readonly netSatang: number;
  /** What the customer pays for one, rounded for the eye. */
  readonly paysSatang: number;
  readonly costSatang: number | null;
  readonly profitSatang: number;
  readonly marginBps: number | null;
  readonly markupBps: number | null;
  /**
   * Under the limit on its own, also paid early. The whole quotation is what
   * counts.
   */
  readonly under: boolean;
  /** The lowest price each that keeps the limit. */
  readonly lowestSatang: number | null;
}

export function lineSums(
  line: PriceLine,
  limitBps: number,
  earlyBps = 0,
  index = line.chosen,
): LineSums {
  const priced = pricedLine(line, index);
  const sums = quotationMoney([priced], { limitBps, earlyBps });
  const cost = costAt(line, index);
  const none = { goodsSatang: 0, offSatang: 0, netSatang: 0 };
  const money = sums?.money.lines[0] ?? none;
  const profit = sums?.profit.profitSatang ?? 0;
  return {
    ...money,
    paysSatang: paysForOne({ ...priced, ...money }),
    costSatang: priced.costSatang,
    profitSatang: profit,
    marginBps: sums?.profit.marginBps ?? null,
    markupBps:
      priced.costSatang === null ? null : shareBps(profit, priced.costSatang),
    under: sums?.profit.under ?? false,
    lowestSatang:
      cost && priceForMargin(priced.quantity, cost, limitBps, earlyBps),
  };
}

/** The price a line starts with: nothing without a cost. */
export function firstPrice(
  quantity: Decimal,
  cost: LineCostDraft | null,
  index: number,
  limitBps: number,
): number | null {
  if (cost === null) return null;
  return priceForMargin(
    quantity,
    { eachE4: cost.eachE4[index] ?? null, extras: cost.extras },
    Math.max(FIRST_MARGIN_BPS, limitBps),
  );
}

const withPrice = (line: PriceLine, eachSatang: number): PriceLine => ({
  ...line,
  quantities: line.quantities.map((quantity, index) =>
    index === line.chosen ? { ...quantity, eachSatang } : quantity,
  ),
});

export function setPrice(line: PriceLine, satang: number): Typed<PriceLine> {
  if (satang < 0) return wrong("ZERO_OR_MORE");
  if (satang > QUOTATION_LIMITS.eachSatang) return wrong("TOO_MUCH");
  const { discount } = line;
  // A price for the customer that is not lower any more is no discount.
  const gone = discount?.kind === "EACH" && discount.value >= satang;
  return typed({
    ...withPrice(line, satang),
    discount: gone ? undefined : discount,
  });
}

/** Below the price it is a discount, above it a new price. */
export function setPays(line: PriceLine, satang: number): Typed<PriceLine> {
  if (satang <= 0) return wrong("ABOVE_ZERO");
  const each = chosenQuantity(line).eachSatang;
  if (each === null || satang >= each)
    return setPrice({ ...line, discount: undefined }, satang);
  return typed({ ...line, discount: { kind: "EACH", value: satang } });
}

export type DiscountUnit = "PERCENT" | "AMOUNT";
export const discountUnit = (
  discount: LineDiscount | undefined,
): DiscountUnit => (discount?.kind === "AMOUNT" ? "AMOUNT" : "PERCENT");

/** The discount as a number of its unit: a share for `PERCENT`. */
export function discountValue(line: PriceLine, limitBps: number): number {
  const { discount } = line;
  if (discount === undefined) return 0;
  if (discount.kind !== "EACH") return discount.value;
  const { goodsSatang, offSatang } = lineSums(line, limitBps);
  return shareBps(offSatang, goodsSatang) ?? 0;
}

export function setDiscount(
  line: PriceLine,
  unit: DiscountUnit,
  value: number,
): Typed<PriceLine> {
  if (value < 0) return wrong("ZERO_OR_MORE");
  const { goodsSatang } = lineSums(line, 0);
  if (value > 0 && value >= (unit === "PERCENT" ? WHOLE_BPS : goodsSatang))
    return wrong("DISCOUNT_TOO_LARGE");
  return typed({ ...line, discount: { kind: unit, value } });
}

/** The same discount in the other unit. The customer pays the same. */
export function swapDiscount(line: PriceLine, limitBps: number): PriceLine {
  const { goodsSatang, offSatang } = lineSums(line, limitBps);
  return {
    ...line,
    discount:
      discountUnit(line.discount) === "PERCENT"
        ? { kind: "AMOUNT", value: offSatang }
        : { kind: "PERCENT", value: shareBps(offSatang, goodsSatang) ?? 0 },
  };
}

/** The price each that leaves `net` for the whole quantity. */
function follow(line: PriceLine, net: number): Typed<PriceLine> {
  const quantity = chosenQuantity(line);
  const { discount } = line;
  const { goodsSatang, offSatang } = lineSums(line, 0);
  const share =
    discount === undefined || discount.kind === "AMOUNT" || goodsSatang === 0
      ? 0
      : discount.kind === "PERCENT"
        ? discount.value
        : (shareBps(offSatang, goodsSatang) ?? 0);
  const list =
    discount?.kind === "AMOUNT"
      ? net + discount.value
      : net / (1 - share / WHOLE_BPS);
  const each = Math.ceil((list * 10 ** quantity.scale) / quantity.units - 1e-6);
  if (!(each > 0) || !Number.isFinite(each)) return wrong("NO_PRICE");
  return setPrice(
    // A new price keeps the size of the discount, not what was paid.
    discount?.kind === "EACH"
      ? { ...line, discount: { kind: "PERCENT", value: share } }
      : line,
    each,
  );
}

const lineCost = (line: PriceLine) => pricedLine(line).costSatang;

export function setProfit(line: PriceLine, satang: number): Typed<PriceLine> {
  const cost = lineCost(line);
  return cost === null ? wrong("NO_PRICE") : follow(line, cost + satang);
}
/** Of the price. */
export function setMargin(line: PriceLine, bps: number): Typed<PriceLine> {
  const cost = lineCost(line);
  if (bps >= WHOLE_BPS) return wrong("UNDER_WHOLE");
  if (cost === null) return wrong("NO_PRICE");
  return follow(line, cost / (1 - bps / WHOLE_BPS));
}
/** On the cost. */
export function setMarkup(line: PriceLine, bps: number): Typed<PriceLine> {
  const cost = lineCost(line);
  if (cost === null || bps <= -WHOLE_BPS) return wrong("NO_PRICE");
  return follow(line, cost * (1 + bps / WHOLE_BPS));
}

export const sameQuantity = (one: Decimal, other: Decimal) =>
  one.units * 10 ** other.scale === other.units * 10 ** one.scale;

export function setQuantity(
  line: PriceLine,
  index: number,
  quantity: Decimal,
): Typed<PriceLine> {
  if (
    line.quantities.some(
      (other, place) => place !== index && sameQuantity(other, quantity),
    )
  )
    return wrong("QUANTITY_TWICE");
  return typed({
    ...line,
    quantities: line.quantities.map((other, place) =>
      place === index ? { ...quantity, eachSatang: other.eachSatang } : other,
    ),
  });
}

/** The Price setter's own cost for one, the same for every quantity. */
export const setOwnCost = (line: PriceLine, e4: number | null): PriceLine => ({
  ...line,
  cost:
    e4 === null
      ? null
      : {
          eachE4: line.quantities.map(() => e4),
          extras: line.cost?.extras ?? [],
        },
});
