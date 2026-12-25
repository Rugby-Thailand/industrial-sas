/**
 * What the search box finds in the open building. Codes, products and lots
 * are matched on any part, so a few letters are enough.
 */
import type {
  BoardPallet,
  BoardProduct,
  PlaceState,
} from "../../../../convex/model/stock/board";
import type { BoardStock, PlacedPallet } from "../data/boardStock";
import { fromThaiKeys } from "./thaiKeys";

/** The printed labels hold the kind before the code. */
const LABEL = /^ISAS:(?:LOCATION|PALLET):1:/i;
export const clearCode = (text: string) => text.trim().replace(LABEL, "");
/** What a hand scanner typed, whatever the language of the keyboard is. */
const either = (pattern: RegExp) => (text: string) =>
  pattern.test(text) || pattern.test(fromThaiKeys(text));
/** Read from a label rather than looked for: "ISAS:PALLET:1:…", "P-000042". */
export const isLabel = either(
  /^\s*(?:ISAS:(?:LOCATION|PALLET):1:.|P-\d+\s*$)/i,
);
/** Nobody types what a printed label holds. */
export const isPrinted = either(/^\s*ISAS:(?:LOCATION|PALLET):1:/i);

/** The place or pallet a typed code or a scanned label names exactly. */
export type CodeHit =
  | { readonly kind: "place"; readonly state: PlaceState }
  | { readonly kind: "pallet"; readonly id: string }
  | null;

type Codes = Pick<BoardStock, "byCode" | "byId" | "pallets">;
/** Pallets without a spot are not on the map, but their labels are read. */
type Loose = readonly { readonly id: string; readonly code: string }[];

export const hitOf = (stock: Codes, text: string, loose: Loose = []): CodeHit =>
  named(stock, clearCode(text), loose) ??
  named(stock, clearCode(fromThaiKeys(text)), loose);

function named(stock: Codes, plain: string, loose: Loose): CodeHit {
  if (!plain) return null;
  // The label of a place or a pallet holds its id.
  const labelled = stock.byId.get(plain);
  if (labelled) return { kind: "place", state: labelled };
  if (stock.pallets.has(plain) || loose.some(({ id }) => id === plain))
    return { kind: "pallet", id: plain };
  const code = plain.toUpperCase();
  const state =
    stock.byCode.get(code) ??
    [...stock.byCode.values()].find(
      ({ place }) => place.code.toUpperCase() === code,
    );
  if (state) return { kind: "place", state };
  // People leave out the "P-" and the zeros of the printed code.
  const digits = /^(?:P-?)?0*(\d{1,6})$/.exec(code)?.[1];
  const full = digits ? `P-${digits.padStart(6, "0")}` : code;
  const isIt = (pallet: Loose[number]) =>
    pallet.code === full || pallet.code.toUpperCase() === code;
  for (const { pallet } of stock.pallets.values())
    if (isIt(pallet)) return { kind: "pallet", id: pallet.id };
  const waiting = loose.find(isIt);
  if (waiting) return { kind: "pallet", id: waiting.id };
  return shortHit(stock, code);
}

/** The map draws "FG1-L04" as "L04". It counts when only one spot ends so. */
function shortHit(stock: Codes, code: string): CodeHit {
  if (!/^[A-Z]/.test(code)) return null;
  const ends = [...stock.byCode.values()].filter(({ place }) =>
    place.code.toUpperCase().endsWith(`-${code}`),
  );
  return ends.length === 1 ? { kind: "place", state: ends[0]! } : null;
}

export interface SearchHits {
  /** What was looked for, in lower case. */
  readonly text: string;
  /** Places that match, or hold something that does, by code. */
  readonly codes: ReadonlySet<string>;
  /** Places whose own code matches. */
  readonly places: readonly PlaceState[];
  readonly pallets: readonly PlacedPallet[];
  readonly products: readonly BoardProduct[];
  /** Pallets without a spot that match, by code, lot or product. */
  readonly waiting: readonly BoardPallet[];
  /** Two products can have a lot of the same name. */
  readonly lots: readonly LotHit[];
}
interface LotHit {
  readonly lot: string;
  readonly productId: string;
  /** In this building, also those without a spot. */
  readonly pallets: number;
}

const bySku = new Intl.Collator("en", { numeric: true });

export function searchBoard(
  { places, pallets }: Pick<BoardStock, "places" | "pallets">,
  products: ReadonlyMap<string, BoardProduct>,
  query: string,
  unplaced: readonly BoardPallet[] = [],
): SearchHits | null {
  const text = clearCode(query).toLowerCase();
  if (!text) return null;
  const has = (value: string | undefined) =>
    value !== undefined && value.toLowerCase().includes(text);
  // They come by age. "FG-10" is looked for before "FG-100".
  const goods = [...products.values()]
    .filter((product) => has(product.name) || has(product.sku))
    .sort((a, b) => bySku.compare(a.sku, b.sku));
  const wanted = new Set(goods.map((product) => product.id));
  const codes = new Set<string>();
  const named = places.filter(({ place }) => has(place.code));
  for (const { place } of named) codes.add(place.code);
  const coded: PlacedPallet[] = [];
  const lots = new Map<string, LotHit>();
  const matches = ({ code, lot, productId }: BoardPallet) => {
    const byLot = has(lot);
    if (byLot) {
      const key = `${productId}|${lot}`;
      const known = lots.get(key)?.pallets ?? 0;
      lots.set(key, { lot, productId, pallets: known + 1 });
    }
    return has(code) || byLot || wanted.has(productId);
  };
  for (const placed of pallets.values()) {
    if (has(placed.pallet.code)) coded.push(placed);
    if (matches(placed.pallet)) codes.add(placed.at.place.code);
  }
  // One that just got its spot can still be in both lists.
  const waiting = unplaced.filter(
    (pallet) => !pallets.has(pallet.id) && matches(pallet),
  );
  return {
    text,
    codes,
    places: named,
    pallets: coded,
    products: goods,
    waiting,
    lots: [...lots.values()],
  };
}
