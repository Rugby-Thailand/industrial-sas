/**
 * What the customer pays for one, in whole satang. The server, the screens of
 * our people and the customer's own page all ask here, so that no two of them
 * say another price. The customer's page loads this file: nothing in it may
 * know about costs or profit.
 */
import type { Decimal } from "../procurement/money";

/**
 * The price for one after the discount of its line. `offSatang` and
 * `netSatang` are those of the line on the paper, for `quantity` of them.
 * Without anything off it is the price itself, and a price that was said for
 * one stays as it was said. Else it is the line by its pieces, half up.
 */
export function paysForOne({
  quantity: { units, scale },
  eachSatang,
  discount,
  offSatang,
  netSatang,
}: {
  readonly quantity: Decimal;
  readonly eachSatang: number;
  readonly discount?:
    | { readonly kind: "PERCENT" | "AMOUNT" | "EACH"; readonly value: number }
    | undefined;
  readonly offSatang: number;
  readonly netSatang: number;
}): number {
  if (discount?.kind === "EACH") return Math.min(eachSatang, discount.value);
  if (offSatang === 0 || units === 0) return eachSatang;
  const pieces = BigInt(units);
  return Number(
    (BigInt(netSatang) * 10n ** BigInt(scale) * 2n + pieces) / (pieces * 2n),
  );
}
