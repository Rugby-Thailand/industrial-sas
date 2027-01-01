/**
 * Amounts as a paper has them. Kept apart from `numbers.ts`: the customer's
 * own page loads this file and nothing about how a price is made.
 */
import type { Decimal } from "../../../../convex/model/procurement/money";

/** Thousands apart, with `least` to `most` decimals. */
export function grouped(value: number, most: number, least = most) {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: least,
    maximumFractionDigits: most,
  });
}
/** "53,928.00" */
export const satangText = (satang: number) => grouped(satang / 100, 2);
/** "18" or "4.76" */
export const bpsText = (bps: number, most = 2) => grouped(bps / 100, most, 0);
export const quantityText = ({ units, scale }: Decimal) =>
  grouped(units / 10 ** scale, scale, 0);
