/**
 * Purchasing amounts and quantities as integers.
 *
 * Money is held in integer minor units of one ISO 4217 currency. A quantity
 * carries its own decimal scale (`units` = quantity × 10^scale), so the
 * precision a requester entered is explicit and never rounded away. Line
 * amounts round half up once per line, using exact BigInt arithmetic.
 */

/** Pilot currencies and their minor-unit exponents. */
export const PROCUREMENT_CURRENCIES = Object.freeze({
  THB: 2,
  USD: 2,
  EUR: 2,
  SGD: 2,
  CNY: 2,
  JPY: 0,
} as const);
export type ProcurementCurrency = keyof typeof PROCUREMENT_CURRENCIES;

export const isProcurementCurrency = (
  value: unknown,
): value is ProcurementCurrency =>
  typeof value === "string" && Object.hasOwn(PROCUREMENT_CURRENCIES, value);

export const MAX_QUANTITY_SCALE = 3;
/** Largest quantity accepted, in whole units. */
export const MAX_QUANTITY = 1_000_000_000;

export interface Decimal {
  /** The value × 10^scale, a non-negative safe integer. */
  readonly units: number;
  readonly scale: number;
}

const DECIMAL = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/u;

/**
 * Parse a non-negative decimal typed by a person ("1,250.5"). Returns null
 * for anything else, including more fractional digits than `maxScale`.
 * Trailing fractional zeros are kept: "2.50" has scale 2.
 */
export function parseDecimal(text: string, maxScale: number): Decimal | null {
  const match = DECIMAL.exec(text.trim());
  if (match === null) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > maxScale) return null;
  const units = Number(`${match[1]!.replaceAll(",", "")}${fraction}`);
  if (!Number.isSafeInteger(units)) return null;
  return { units, scale: fraction.length };
}

/** The decimal text of `units` at `scale`, without grouping. */
export function formatDecimal(units: number, scale: number): string {
  if (scale === 0) return String(units);
  const digits = String(Math.abs(units)).padStart(scale + 1, "0");
  const sign = units < 0 ? "-" : "";
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/**
 * Typed quantity text as integer units at `scale`, or null when invalid,
 * more precise than `scale`, below `minimum`, or outside safe integers.
 */
export function quantityUnitsAt(
  text: string,
  scale: number,
  minimum = 1,
): number | null {
  const parsed = parseDecimal(text, MAX_QUANTITY_SCALE);
  if (parsed === null || parsed.scale > scale) return null;
  const units = parsed.units * 10 ** (scale - parsed.scale);
  return Number.isSafeInteger(units) && units >= minimum ? units : null;
}

/** Minor units from a typed amount in the currency's major unit. */
export function parseMoney(
  text: string,
  currency: ProcurementCurrency,
): number | null {
  const exponent = PROCUREMENT_CURRENCIES[currency];
  const parsed = parseDecimal(text, exponent);
  if (parsed === null) return null;
  const minor = parsed.units * 10 ** (exponent - parsed.scale);
  return Number.isSafeInteger(minor) ? minor : null;
}

export function formatMoney(
  minor: number,
  currency: ProcurementCurrency,
): string {
  return formatDecimal(minor, PROCUREMENT_CURRENCIES[currency]);
}

/**
 * quantity × unit price, rounded half up to a minor unit. Null when the
 * result is not a safe integer.
 */
export function lineAmountMinor(
  quantity: Decimal,
  unitPriceMinor: number,
): number | null {
  const divisor = 10n ** BigInt(quantity.scale);
  const exact = BigInt(quantity.units) * BigInt(unitPriceMinor);
  const rounded = (exact * 2n + divisor) / (divisor * 2n);
  return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
}

/** The sum of line amounts, or null when it leaves the safe integer range. */
export function totalMinor(amounts: readonly number[]): number | null {
  let total = 0;
  for (const amount of amounts) {
    total += amount;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}
