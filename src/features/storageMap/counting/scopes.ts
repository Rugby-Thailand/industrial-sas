/** What a count can be about, and which spots that are. */
import type { PlaceState } from "../../../../convex/model/stock/board";
import { expectedIn } from "../../../../convex/model/stock/counting";

/** Spots one change adds to a count, and the most one count can have. */
export const COUNT_PART = 300;
export const MOST_IN_COUNT = 600;

export const SCOPES = ["PICKED", "DUE", "AREA", "PRODUCT", "BUILDING"] as const;
export type Scope = (typeof SCOPES)[number];

export const hasStock = (state: PlaceState) =>
  state.seats.some((seat) => seat.state === "stored");

/** The areas of the plan with stock, and how many spots of each have some. */
export function areasOf(places: readonly PlaceState[]) {
  const areas = new Map<string, number>();
  for (const state of places)
    if (hasStock(state))
      areas.set(state.place.group, (areas.get(state.place.group) ?? 0) + 1);
  return areas;
}

/** Products that stand somewhere, and on how many spots. */
export function stockedProducts(places: readonly PlaceState[]) {
  const products = new Map<string, number>();
  for (const state of places)
    for (const id of new Set(expectedIn(state).map((one) => one.productId)))
      products.set(id, (products.get(id) ?? 0) + 1);
  return products;
}

export interface Chosen {
  readonly scope: Scope;
  /** Picked on the map, by id. */
  readonly picked: ReadonlySet<string>;
  /** Due for a count, by id. */
  readonly due: ReadonlySet<string>;
  readonly area: string | null;
  readonly productId: string | null;
}

/** The spots of a scope in the order of the plan. Only picked ones may be empty. */
export function placesIn(
  places: readonly PlaceState[],
  { scope, picked, due, area, productId }: Chosen,
): readonly PlaceState[] {
  switch (scope) {
    case "PICKED":
      return places.filter(({ place }) => picked.has(place.id));
    case "DUE":
      return places.filter(({ place }) => due.has(place.id));
    case "AREA":
      return places.filter(
        (state) => state.place.group === area && hasStock(state),
      );
    case "PRODUCT":
      return places.filter((state) =>
        expectedIn(state).some((pallet) => pallet.productId === productId),
      );
    case "BUILDING":
      return places.filter(hasStock);
  }
}
