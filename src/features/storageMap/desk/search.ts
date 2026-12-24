/**
 * What the search box finds in the open building. Codes, products and lots
 * are matched on any part, so a few letters are enough.
 */
import type {
  BoardProduct,
  PlaceState,
} from "../../../../convex/model/stock/board";
import type { BoardStock, PlacedPallet } from "../data/boardStock";
import { fromThaiKeys } from "./thaiKeys";

/** The printed labels hold the kind before the code. */
const LABEL = /^ISAS:(?:LOCATION|PALLET):1:/i;
export const clearCode = (text: string) => text.trim().replace(LABEL, "");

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
  /** Lots with their pallets in this building. */
  readonly lots: ReadonlyMap<string, readonly PlacedPallet[]>;
}

export function searchBoard(
  { places, pallets }: Pick<BoardStock, "places" | "pallets">,
  products: ReadonlyMap<string, BoardProduct>,
  query: string,
): SearchHits | null {
  const text = clearCode(query).toLowerCase();
  if (!text) return null;
  const has = (value: string | undefined) =>
    value !== undefined && value.toLowerCase().includes(text);
  const goods = [...products.values()].filter(
    (product) => has(product.name) || has(product.sku),
  );
  const wanted = new Set(goods.map((product) => product.id));
  const codes = new Set<string>();
  const named = places.filter(({ place }) => has(place.code));
  for (const { place } of named) codes.add(place.code);
  const coded: PlacedPallet[] = [];
  const lots = new Map<string, PlacedPallet[]>();
  for (const placed of pallets.values()) {
    const { pallet, at } = placed;
    const byCode = has(pallet.code);
    const byLot = has(pallet.lot);
    if (byCode) coded.push(placed);
    if (byLot) {
      const lot = lots.get(pallet.lot);
      if (lot) lot.push(placed);
      else lots.set(pallet.lot, [placed]);
    }
    if (byCode || byLot || wanted.has(pallet.productId))
      codes.add(at.place.code);
  }
  return {
    text,
    codes,
    places: named,
    pallets: coded,
    products: goods,
    lots,
  };
}
