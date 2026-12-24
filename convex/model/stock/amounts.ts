/**
 * How much of a product, in its own unit: pieces are whole, and what is
 * counted by weight or length has up to three decimals. The same rule as when
 * goods are packed.
 */
import { quantityPrecision, quantityToMinor } from "../finishedGoods/packing";

export const countsWhole = (unit: string) => quantityPrecision(unit) === 0;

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
