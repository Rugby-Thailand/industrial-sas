/**
 * Numbers of a quotation as people type and read them. The server keeps whole
 * satang, ten-thousandths of a baht for a cost, and hundredths of a percent.
 */
import {
  parseDecimal,
  type Decimal,
} from "../../../convex/model/procurement/money";
import { QUOTATION_LIMITS } from "../../../convex/model/sales/quotations";
import { grouped, satangText } from "./paper/amounts";

export { bpsText, quantityText, satangText } from "./paper/amounts";

const withoutSpaces = (text: string) => text.replace(/\s/gu, "");

const at = (text: string, decimals: number): number | null => {
  const parsed = parseDecimal(withoutSpaces(text), decimals);
  if (parsed === null) return null;
  const units = parsed.units * 10 ** (decimals - parsed.scale);
  return Number.isSafeInteger(units) ? units : null;
};

/** The most pieces one quantity may be, as people read it. */
export const mostQuantity = grouped(QUOTATION_LIMITS.quantityUnits, 0);
/** Whether it is a number, and only more pieces than a quantity may be. */
export const tooMany = (text: string) => {
  const parsed = parseDecimal(
    withoutSpaces(text),
    QUOTATION_LIMITS.quantityScale,
  );
  return parsed !== null && parsed.units > QUOTATION_LIMITS.quantityUnits;
};

/** The most one piece may cost the customer, as people read it. */
export const mostPrice = satangText(QUOTATION_LIMITS.eachSatang);

/** "4.20" as satang; `null` is not a price. */
export const readSatang = (text: string) => at(text, 2);
/** "3.4440" as ten-thousandths of a baht. */
export const readE4 = (text: string) => at(text, 4);
/** "18.5" as hundredths of a percent. */
export const readBps = (text: string) => at(text, 2);
/** Also below zero, for a profit or a margin. */
export function readSigned(text: string): number | null {
  const typed = withoutSpaces(text);
  const size = at(typed.replace(/^[-−]/u, ""), 2);
  return size === null ? null : /^[-−]/u.test(typed) ? -size : size;
}

/** "12,000" or "2.5", as short as it can be; `null` when it is no quantity. */
export function readQuantity(text: string): Decimal | null {
  const parsed = parseDecimal(
    withoutSpaces(text),
    QUOTATION_LIMITS.quantityScale,
  );
  if (
    parsed === null ||
    parsed.units < 1 ||
    parsed.units > QUOTATION_LIMITS.quantityUnits
  )
    return null;
  let { units, scale } = parsed;
  while (scale > 0 && units % 10 === 0) {
    units /= 10;
    scale -= 1;
  }
  return { units, scale };
}

/** Every quantity in what the customer said: "8,000, 12,000 or 20,000". */
export function quantitiesIn(text: string | undefined): Decimal[] {
  const found = (text ?? "").match(/\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?/gu) ?? [];
  const read = found.flatMap((one) => readQuantity(one) ?? []);
  return read
    .filter(
      (one, index) =>
        !read
          .slice(0, index)
          .some(
            ({ units, scale }) => units === one.units && scale === one.scale,
          ),
    )
    .slice(0, QUOTATION_LIMITS.quantities);
}

/** "9,072", for a profit, where satang only distract. */
export const bahtText = (satang: number) => grouped(satang / 100, 0);
/** "3.444": a cost keeps the decimals it has. */
export const e4Text = (e4: number) => grouped(e4 / 10_000, 4, 2);
