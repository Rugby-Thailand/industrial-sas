/**
 * How long the stock of a product lasts, and how much to order: at least the
 * minimum, up to the wanted level, in full pallets.
 */

import { palletCount } from "./receiving";
import { roundPieces } from "./shipping";

/** Use is measured over the last eight weeks, today included. */
export const USE_DAYS = 56;
/** What counts as used: it left this building for good or for another one. */
export const USE_KINDS: ReadonlySet<string> = new Set([
  "SHIPPED",
  "USED",
  "SENT_TO_BUILDING",
]);

/** Pieces a day, from the day rows of the last `USE_DAYS` days. */
export function usedADay(
  days: Iterable<{ readonly kind: string; readonly pieces: number }>,
) {
  let used = 0;
  // Pieces leave as negative numbers; a day that was undone adds up to zero.
  for (const { kind, pieces } of days) if (USE_KINDS.has(kind)) used -= pieces;
  return Math.max(0, used) / USE_DAYS;
}

/** Whole days the stock lasts, or null when hardly anything leaves. */
export const lastsDays = (pieces: number, perDay: number) =>
  perDay < 0.5 ? null : Math.floor(pieces / perDay);

export interface StockLevel {
  readonly least: number;
  readonly orderUpTo?: number | undefined;
  readonly here: number;
  readonly coming: number;
  readonly perPallet?: number | undefined;
}

/** Without a level to order up to, twice the minimum. */
export const orderLevel = (level: Pick<StockLevel, "least" | "orderUpTo">) =>
  level.orderUpTo ?? level.least * 2;

/** How many pieces to order, in full pallets. */
export function wantedOf(level: StockLevel) {
  // In whole thousandths: 4.2 / 0.6 is a little more than 7 otherwise.
  const thousandths = (pieces: number) => Math.round(pieces * 1_000);
  const missing = thousandths(orderLevel(level) - level.here - level.coming);
  const perPallet = thousandths(level.perPallet ?? 0) || 1_000;
  return missing > 0
    ? roundPieces((Math.ceil(missing / perPallet) * perPallet) / 1_000)
    : 0;
}

export const isLow = (level: Pick<StockLevel, "least" | "here">) =>
  level.here < level.least;

/** The least of one product to keep in a building, and what is coming. */
export interface Minimum {
  readonly product: { readonly productId: string };
  readonly least: number;
  readonly orderUpTo: number | null;
  readonly coming: number;
  readonly perPallet: number | null;
}

/** What is below its minimum and how much to order, the shortest first. */
export const lowOf = <T extends Minimum>(
  minimums: readonly T[],
  piecesHere: ReadonlyMap<string, number>,
) =>
  minimums
    .flatMap((minimum) => {
      const here = piecesHere.get(minimum.product.productId) ?? 0;
      if (!isLow({ least: minimum.least, here })) return [];
      const { orderUpTo, perPallet, ...known } = minimum;
      const pieces = wantedOf({
        ...known,
        here,
        orderUpTo: orderUpTo ?? undefined,
        perPallet: perPallet ?? undefined,
      });
      return [
        {
          ...minimum,
          here,
          wanted: {
            pieces,
            pallets: perPallet ? palletCount(pieces, perPallet) : null,
          },
        },
      ];
    })
    .sort((a, b) => a.here / a.least - b.here / b.least);
