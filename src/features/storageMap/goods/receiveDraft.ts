/**
 * What somebody fills in while goods come off a truck, and what the server
 * will make of it. See `convex/stock/deliveriesReceiving.ts`.
 */
import {
  lotKey,
  lotProblem,
  palletCount,
  splitOver,
  takesIn,
  type LotProblem,
} from "../../../../convex/model/stock/receiving";
import { roundPieces } from "../../../../convex/model/stock/shipping";

/** Pallets one change may make. */
export const MOST_PALLETS = 60;

/** One product of the delivery, as `deliveryRefs.get` answers it. */
export interface DueLine {
  readonly product: { readonly productId: string; readonly name: string };
  readonly due: number;
  readonly suggested: {
    readonly piecesPerPallet: number | null;
    readonly lot: string;
    /** Null: its lots have no date. */
    readonly expiresOn: string | null;
  };
}

export interface CameLine {
  readonly key: number;
  readonly productId: string;
  readonly on: boolean;
  /** Undefined: everything that is due, without the refused ones. */
  readonly pieces: number | null | undefined;
  readonly perPallet: number | null;
  readonly lot: string;
  readonly expiresOn: string;
  /** Somebody looked at the date on the label. */
  readonly dateTyped: boolean;
  /** The fields for refused pieces are open. */
  readonly refuse: boolean;
  readonly refused: number | null;
  readonly refusedReason: string;
}

const startLine = (
  key: number,
  { product, due, suggested }: DueLine,
): CameLine => ({
  key,
  productId: product.productId,
  on: due > 0,
  pieces: undefined,
  perPallet: suggested.piecesPerPallet,
  lot: suggested.lot,
  expiresOn: suggested.expiresOn ?? "",
  dateTyped: false,
  refuse: false,
  refused: null,
  refusedReason: "",
});
export const startLines = (delivery: readonly DueLine[]): CameLine[] =>
  delivery.map((line, key) => startLine(key, line));

/** Somebody may change the delivery while it is received. */
export function alignLines(
  lines: readonly CameLine[],
  delivery: readonly DueLine[],
): readonly CameLine[] {
  const has = (list: readonly string[], id: string) => list.includes(id);
  const wanted = delivery.map(({ product }) => product.productId);
  const there = lines.map(({ productId }) => productId);
  const added = delivery.filter(
    ({ product }) => !has(there, product.productId),
  );
  if (!added.length && there.every((id) => has(wanted, id))) return lines;
  const next = Math.max(-1, ...lines.map(({ key }) => key)) + 1;
  return [
    ...lines.filter(({ productId }) => has(wanted, productId)),
    ...added.map((line, i) => startLine(next + i, line)),
  ];
}

/** By lot: the dates of lots that are in the stock already. */
export type SavedDates = Readonly<Record<string, string>>;

/**
 * Until somebody types a date on a line it has the one its lot is known with,
 * else the one of another line with the same lot.
 */
export function withSavedDates(
  lines: readonly CameLine[],
  saved: SavedDates,
): readonly CameLine[] {
  const typed = new Map<string, string>();
  const guessed = new Map<string, string>();
  for (const { on, lot, expiresOn, dateTyped } of lines) {
    const dates = dateTyped ? typed : guessed;
    const key = lotKey(lot);
    if (on && key && expiresOn && !dates.has(key)) dates.set(key, expiresOn);
  }
  return lines.map((line) => {
    if (line.dateTyped) return line;
    const key = lotKey(line.lot);
    const expiresOn = saved[key] ?? typed.get(key) ?? guessed.get(key);
    return expiresOn === undefined ? line : { ...line, expiresOn };
  });
}

/** The same product with another lot, below the lines it has. */
export function withAnotherLot(
  lines: readonly CameLine[],
  of: DueLine,
): CameLine[] {
  const last = lines
    .map(({ productId }) => productId)
    .lastIndexOf(of.product.productId);
  const next: CameLine = {
    ...startLine(Math.max(...lines.map(({ key }) => key)) + 1, of),
    on: true,
    pieces: null,
    lot: "",
    expiresOn: "",
  };
  return [...lines.slice(0, last + 1), next, ...lines.slice(last + 1)];
}

export const refusedOf = (line: CameLine) =>
  line.refuse ? (line.refused ?? 0) : 0;
/** Good pieces of a line; null while the field is empty. */
export const piecesOf = (line: CameLine, due: number) =>
  line.pieces === undefined
    ? Math.max(0, roundPieces(due - refusedOf(line)))
    : line.pieces;

export interface CameSum {
  readonly pieces: number;
  /** More than may go into stock. */
  readonly extra: number;
  readonly pallets: number;
  /** Pieces on the last pallet, when it is not a full one. */
  readonly last: number | null;
  /** Still due after this, on the last line of its product. */
  readonly stays: number;
}

/** Several lots of a product share what is due, in their order. */
export function sumsOf(
  lines: readonly CameLine[],
  delivery: readonly DueLine[],
  overPercent: number,
): ReadonlyMap<number, CameSum> {
  const sums = new Map<number, CameSum>();
  for (const { product, due } of delivery) {
    let room = takesIn(due, overPercent);
    let left = due;
    const mine = lines.filter(
      (line) => line.on && line.productId === product.productId,
    );
    for (const [i, line] of mine.entries()) {
      const pieces = piecesOf(line, due) ?? 0;
      const good = Math.min(pieces, room);
      room = roundPieces(room - good);
      left = Math.max(0, roundPieces(left - good));
      const each = line.perPallet ?? 0;
      const split =
        palletCount(good, each) > 0 && palletCount(good, each) <= 10_000
          ? splitOver(good, each)
          : [];
      const last = split.at(-1);
      sums.set(line.key, {
        pieces,
        extra: roundPieces(pieces - good),
        pallets: palletCount(good, each),
        last:
          split.length > 1 && last !== undefined && last < each ? last : null,
        stays: i === mine.length - 1 ? left : 0,
      });
    }
  }
  return sums;
}

/** What is wrong with the lot or its date, before the server is asked. */
export function ownLotProblem(
  line: CameLine,
  lines: readonly CameLine[],
  delivery: readonly DueLine[],
  today: string,
): LotProblem | null {
  const about = (productId: string) =>
    delivery.find(({ product }) => product.productId === productId);
  const dated = (productId: string) =>
    about(productId)?.suggested.expiresOn != null;
  const before = lines
    .slice(0, lines.indexOf(line))
    .find(
      (other) =>
        other.on && other.lot.trim() && lotKey(other.lot) === lotKey(line.lot),
    );
  return lotProblem({
    productId: line.productId,
    code: line.lot,
    expiresOn: line.expiresOn || undefined,
    dated: dated(line.productId),
    known: before
      ? {
          productId: before.productId,
          productName: about(before.productId)?.product.name ?? "",
          expiresOn: before.expiresOn || undefined,
        }
      : null,
    today,
  });
}
