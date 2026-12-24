/**
 * Taking goods in: how much of a delivery becomes stock, how it is split over
 * pallets, and whether a lot and its date can be right.
 */
import { isIsoDate, type IsoDate } from "../hr/calendar";
import { roundPieces } from "./shipping";

export const REFUSED_REASONS = [
  "DAMAGED",
  "WRONG_PRODUCT",
  "TOO_OLD",
  "WET",
] as const;
export const RETURN_REASONS = [
  "WRONG_PRODUCT",
  "DAMAGED",
  "TOO_MANY",
  "REFUSED",
] as const;
export const LOT_REASONS = [
  "TYPED_WRONG",
  "SUPPLIER_CHANGED",
  "PRICE_CAME_LATER",
  "OTHER",
] as const;
/** Why goods are kept apart. */
export const MORE_THAN_ORDERED = "MORE_THAN_ORDERED";
/** Why returned goods are on hold. */
export const CAME_BACK = "CAME_BACK";
/** Why pallets of a transfer that never arrived are written off. */
export const LOST = "LOST";

export interface DeliveryAmounts {
  readonly quantity: number;
  readonly received: number;
}
/** What is still to come. Refused pieces stay due: the supplier owes them. */
export const dueOf = (line: DeliveryAmounts) =>
  Math.max(0, roundPieces(line.quantity - line.received));

/** How much may go into stock: what is due, and a little more if allowed. */
export const takesIn = (due: number, overPercent: number) =>
  due + Math.floor((due * overPercent) / 100);

/** How many pallets these pieces need. */
export const palletCount = (pieces: number, perPallet: number) =>
  pieces > 0 && perPallet > 0 ? Math.ceil(pieces / perPallet) : 0;

/** The pieces on each pallet: full ones, and the rest on the last. */
export function splitOver(pieces: number, perPallet: number): number[] {
  const count = palletCount(pieces, perPallet);
  return Array.from({ length: count }, (_, i) =>
    i < count - 1 ? perPallet : roundPieces(pieces - perPallet * (count - 1)),
  );
}

/** A lot is compared in upper case, without spaces around it. */
export const lotKey = (code: string) => code.trim().toUpperCase();
export const MAX_LOT = 24;

/**
 * The lot code to start with when the label has none: initials or article
 * code, year and month, and the half of the month.
 */
export function usualLot(
  product: { readonly name: string; readonly sku: string },
  day: IsoDate,
) {
  // Labels and scanners only take plain letters, so a Thai name is no help.
  const initials = product.name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z]/.test(word))
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
  const start =
    initials ||
    product.sku
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 6)
      .toUpperCase();
  const [year = "", month = "", date = ""] = day.split("-");
  return `${start}-${year.slice(2)}${month}${Number(date) < 16 ? "A" : "B"}`;
}

export interface KnownLot {
  readonly productId: string;
  readonly productName: string;
  readonly expiresOn?: string | undefined;
}
export type LotProblem =
  | { readonly code: "LOT_MISSING" | "LOT_TOO_LONG" }
  | {
      readonly code: "LOT_OTHER_PRODUCT";
      readonly values: { readonly lot: string; readonly product: string };
    }
  | { readonly code: "DATE_MISSING" | "DATE_INVALID" | "DATE_PASSED" }
  | {
      readonly code: "LOT_OTHER_DATE";
      readonly values: { readonly lot: string; readonly date: string };
    }
  /** It came in before its product had a date: correct the lot first. */
  | {
      readonly code: "LOT_WITHOUT_DATE";
      readonly values: { readonly lot: string };
    };

/** Why goods cannot come in under this lot and date, or null. */
export function lotProblem(input: {
  readonly productId: string;
  readonly code: string;
  readonly expiresOn?: string | undefined;
  /** The product's lots have a best-before date. */
  readonly dated: boolean;
  readonly known: KnownLot | null;
  readonly today: IsoDate;
}): LotProblem | null {
  const { productId, expiresOn, dated, known, today } = input;
  const lot = lotKey(input.code);
  if (!lot) return { code: "LOT_MISSING" };
  if (lot.length > MAX_LOT) return { code: "LOT_TOO_LONG" };
  if (known && known.productId !== productId)
    return {
      code: "LOT_OTHER_PRODUCT",
      values: { lot, product: known.productName },
    };
  if (expiresOn === undefined) return dated ? { code: "DATE_MISSING" } : null;
  if (!isIsoDate(expiresOn)) return { code: "DATE_INVALID" };
  if (expiresOn < today) return { code: "DATE_PASSED" };
  if (!known || known.expiresOn === expiresOn) return null;
  return known.expiresOn === undefined
    ? { code: "LOT_WITHOUT_DATE", values: { lot } }
    : { code: "LOT_OTHER_DATE", values: { lot, date: known.expiresOn } };
}

/**
 * The supplier and its delivery note as they are compared, so the same paper
 * is noticed when it is entered twice.
 */
export const noteKey = (supplier: string, note: string) =>
  `${supplier.trim().toLowerCase()}|${note.trim().toLowerCase()}`;
