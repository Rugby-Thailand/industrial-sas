/**
 * What the search box finds in the open building. Codes, products and lots
 * are matched on any part, so a few letters are enough.
 */
import type {
  BoardProduct,
  PlaceState,
} from "../../../../convex/model/stock/board";
import type { BoardStock, PlacedPallet } from "../data/boardStock";

/** The printed labels hold the kind before the code. */
const LABEL = /^ISAS:(?:LOCATION|PALLET):1:/i;
export const clearCode = (text: string) => text.trim().replace(LABEL, "");

/** The place or pallet a typed code or a scanned label names exactly. */
export type CodeHit =
  | { readonly kind: "place"; readonly state: PlaceState }
  | { readonly kind: "pallet"; readonly id: string }
  | null;

export function hitOf(
  stock: Pick<BoardStock, "byCode" | "byId" | "pallets">,
  text: string,
): CodeHit {
  const plain = clearCode(text);
  if (!plain) return null;
  // The label of a place or a pallet holds its id.
  const labelled = stock.byId.get(plain);
  if (labelled) return { kind: "place", state: labelled };
  if (stock.pallets.has(plain)) return { kind: "pallet", id: plain };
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
  for (const { pallet } of stock.pallets.values())
    if (pallet.code === full || pallet.code.toUpperCase() === code)
      return { kind: "pallet", id: pallet.id };
  return null;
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
