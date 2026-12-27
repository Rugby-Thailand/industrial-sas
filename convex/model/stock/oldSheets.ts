/**
 * The rules of turning the old paper sheets of a job into its pallets: which
 * numbers of a sheet can be used, what has to be asked, and in which order
 * the stickers come. Nothing here fills in what no sheet says.
 */
import { amountOk, MOST_ON_PALLET, MOST_PIECES } from "./amounts";
import { roundPieces } from "./shipping";

/** Each sheet becomes a pallet, and one change holds so many of those. */
export const MAX_SHEETS = 50;
/** Why a sheet is void that a pallet took the place of. */
export const ON_PALLET = "ON_PALLET";

export interface SheetPieces {
  /** Of the whole job: the same on each of its sheets. */
  readonly quantity?: number | undefined;
  /** On the pallet of this sheet, as it left the factory. */
  readonly factoryQuantity?: number | undefined;
}

/**
 * The pieces on the pallet of a sheet. Null: the sheet does not say it, or
 * says more than the whole job, which is a misread box.
 */
export const piecesOnSheet = (
  { quantity, factoryQuantity }: SheetPieces,
  unit: string,
): number | null =>
  factoryQuantity !== undefined &&
  amountOk(factoryQuantity, unit, MOST_ON_PALLET) &&
  (!quantity || quantity <= 0 || factoryQuantity <= quantity)
    ? factoryQuantity
    : null;

export interface JobSize {
  /** What was ordered, as the sheets here say it. Sheets can disagree. */
  readonly totals: readonly (number | undefined)[];
  /** Pieces on the pallets of the sheets here. */
  readonly here: number;
  /** Pieces that left on sheets. Null: one of those does not say it. */
  readonly gone: number | null;
}

/**
 * What the job can have as "ordered", without what left on paper: the total
 * of its sheets, or what is here when that is all there will be. One answer
 * needs no question.
 */
export function orderedChoices(
  { totals, here, gone }: JobSize,
  unit: string,
): number[] {
  const said = totals.flatMap((total) => {
    const left = roundPieces((total ?? 0) - (gone ?? 0));
    return amountOk(left, unit, MOST_PIECES) ? [left] : [];
  });
  return [...new Set([...said, here])].sort((a, b) => a - b);
}

/** The total of the sheets, when the job became smaller than that. */
export const orderedAtFirst = (
  totals: readonly (number | undefined)[],
  ordered: number,
) => {
  const most = Math.max(0, ...totals.map((total) => total ?? 0));
  return most > ordered ? most : undefined;
};

export interface SheetSpot {
  /** The code of its building, or "" while nobody knows it. */
  readonly building: string;
  /** The code of its spot, or "" when it stands on none. */
  readonly spot: string;
  /** When the sheet was scanned. */
  readonly at: number;
}

/**
 * The way somebody walks to put the stickers on: building by building, spot
 * by spot, and at the end what stands on no spot.
 */
export function inSpotOrder(a: SheetSpot, b: SheetSpot) {
  const byCode = (x: string, y: string) =>
    Number(!x) - Number(!y) || x.localeCompare(y, "en", { numeric: true });
  return (
    byCode(a.building, b.building) || byCode(a.spot, b.spot) || a.at - b.at
  );
}

const NAMED = 3;
/** "P-000101–P-000103", or the first ones when there are others between. */
export function codesText(codes: readonly string[]) {
  const sorted = [...codes].sort();
  if (sorted.length <= NAMED - 1) return sorted.join(", ");
  const numbers = sorted.map((code) => Number(code.replace(/\D/g, "")));
  if (numbers.every((n, i) => !i || n === numbers[i - 1]! + 1))
    return `${sorted[0]}–${sorted.at(-1)}`;
  const more = sorted.length - NAMED;
  return sorted.slice(0, NAMED).join(", ") + (more ? ` +${more}` : "");
}
