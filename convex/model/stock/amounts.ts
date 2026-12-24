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
