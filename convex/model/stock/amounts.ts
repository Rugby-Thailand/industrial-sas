/**
 * How much of a product, in its own unit: pieces are whole, and what is
 * counted by weight or length has up to three decimals. The same rule as when
 * goods are packed.
 */
import { quantityPrecision, quantityToMinor } from "../finishedGoods/packing";

export const countsWhole = (unit: string) => quantityPrecision(unit) === 0;

/** More pieces than one pallet has is a typing mistake. */
export const MOST_ON_PALLET = 999_999;
/** And so is more than this of one product, or in one job. */
export const MOST_PIECES = 9_999_999;

/** Above zero, and no finer than the unit allows. */
export const amountOk = (value: number, unit: string, most: number) =>
  value <= most && quantityToMinor(value, unit) !== null;

/** The unit goods share, or none: a sentence then says "pieces". */
export function sharedUnit(all: Iterable<string>) {
  const units = new Set(all);
  return units.size === 1 ? [...units][0]! : "";
}

/** A size in metres, to the millimetre where there is one: "1.20 × 1.005 × ?". */
export const sizeText = (sides: readonly (number | null | undefined)[]) =>
  sides
    .map((mm) => (mm ? (mm / 1000).toFixed(3).replace(/0$/, "") : "?"))
    .join(" × ");

/** "1,200" and "1 200 000", with a decimal point or without. */
const THOUSANDS = /^[1-9]\d{0,2}(?:([ ,])\d{3})(?:\1\d{3})*(?:\.\d*)?$/;
/** "12", "1.25", ".5" and "1.". */
const PLAIN = /^(?:\d+\.?\d*|\.\d+)$/;
/** "0,125" and "1,5": here the comma can only be the decimal mark. */
const DECIMAL_COMMA = /^(?:0,\d*|\d+,\d{0,2})$/;

/** Thai digits as the usual ones. */
export const arabicDigits = (text: string) =>
  text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

/**
 * Digits as people type them, also Thai ones. Null for anything that can be
 * read in two ways, such as "1,2000": a wrong number is worse than a question.
 */
export function readNumber(text: string, whole: boolean): number | null {
  const plain = arabicDigits(text.trim().replace(/\s/g, " "));
  const digits = THOUSANDS.test(plain)
    ? plain.replace(/[ ,]/g, "")
    : !whole && DECIMAL_COMMA.test(plain)
      ? plain.replace(",", ".")
      : plain;
  if (!PLAIN.test(digits)) return null;
  const value = Number(digits);
  return whole && !Number.isInteger(value) ? null : value;
}
