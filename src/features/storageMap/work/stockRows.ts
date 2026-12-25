/** The rows of the stock lists: by product, by lot and by spot. */
import type { IsoDate } from "../../../../convex/model/hr/calendar";
import type {
  BoardPallet,
  BoardProduct,
  PlaceState,
} from "../../../../convex/model/stock/board";
import { fitOf, roomFor } from "../../../../convex/model/stock/fit";
import { leavesAt, roundPieces } from "../../../../convex/model/stock/shipping";
import { daysInStock } from "../engine";
import { groupBy } from "../parts/groupBy";

export const STOCK_VIEWS = ["products", "lots", "spots"] as const;
export type StockView = (typeof STOCK_VIEWS)[number];
export const SORTS = {
  products: ["most", "oldest", "name"],
  lots: ["first", "oldest", "product"],
  spots: ["plan", "room", "fullest", "oldest"],
} as const satisfies Record<StockView, readonly string[]>;
export type SortOf<View extends StockView> = (typeof SORTS)[View][number];

const piecesOf = (pallets: readonly BoardPallet[]) =>
  roundPieces(pallets.reduce((sum, { pieces }) => sum + pieces, 0));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const oldestOf = (pallets: readonly BoardPallet[], now: number) =>
  pallets.reduce(
    (most, pallet) => Math.max(most, daysInStock(pallet.since, now)),
    0,
  );

/** A pallet in this building; one without a spot yet waits for it. */
export interface StockPallet {
  readonly pallet: BoardPallet;
  readonly at?: PlaceState;
}

export interface ProductRow {
  readonly productId: string;
  readonly name: string;
  readonly pallets: number;
  readonly pieces: number;
  readonly spots: number;
  /** Pallets without a spot. */
  readonly waiting: number;
  /** Days in stock. */
  readonly oldest: number;
}
export function productRows(
  stock: readonly StockPallet[],
  products: ReadonlyMap<string, BoardProduct>,
  now: number,
  sort: SortOf<"products">,
): ProductRow[] {
  const rows = [...groupBy(stock, ({ pallet }) => pallet.productId)].map(
    ([productId, group]): ProductRow => {
      const pallets = group.map(({ pallet }) => pallet);
      return {
        productId,
        name: products.get(productId)?.name ?? "",
        pallets: pallets.length,
        pieces: piecesOf(pallets),
        spots: new Set(group.flatMap(({ at }) => at?.place.id ?? [])).size,
        waiting: group.filter(({ at }) => !at).length,
        oldest: oldestOf(pallets, now),
      };
    },
  );
  return rows.sort(
    (a, b) =>
      (sort === "most"
        ? b.pallets - a.pallets
        : sort === "oldest"
          ? b.oldest - a.oldest
          : 0) || a.name.localeCompare(b.name),
  );
}

export interface LotRow {
  readonly lot: string;
  readonly productId: string;
  readonly name: string;
  readonly pallets: number;
  /** Of these pallets: a filter may leave out others of the lot. */
  readonly ids: readonly string[];
  readonly pieces: number;
  readonly expires: string | undefined;
  /** Its product has a best-before date, but nobody entered the one of this. */
  readonly undated: boolean;
  readonly oldest: number;
  readonly held: boolean;
  /** The day it leaves by, as shipments book it. */
  readonly rank: IsoDate;
}
export function lotRows(
  pallets: readonly BoardPallet[],
  products: ReadonlyMap<string, BoardProduct>,
  {
    now,
    dayOf,
  }: { readonly now: number; readonly dayOf: (at: number) => IsoDate },
  sort: SortOf<"lots">,
): LotRow[] {
  const dated = (id: string) => products.get(id)?.shelfLifeDays !== undefined;
  const rows = [
    ...groupBy(
      // Goods without a lot are only listed where they should have one.
      pallets.filter(({ productId, lot }) => lot !== "" || dated(productId)),
      ({ productId, lot }) => `${productId}|${lot}`,
    ).values(),
  ].map((group): LotRow => {
    const { lot, productId, expires } = group[0]!;
    return {
      lot,
      productId,
      name: products.get(productId)?.name ?? "",
      pallets: group.length,
      ids: group.map(({ id }) => id),
      pieces: piecesOf(group),
      expires,
      undated: expires === undefined && dated(productId),
      oldest: oldestOf(group, now),
      held: group.some(({ hold }) => hold !== undefined),
      rank: group.map((pallet) => leavesAt(pallet, dayOf)).sort()[0]!,
    };
  });
  return rows.sort(
    (a, b) =>
      (sort === "first"
        ? // Nobody knows how urgent these are. Lots that need no date come last.
          Number(b.undated) - Number(a.undated) ||
          Number(a.expires === undefined) - Number(b.expires === undefined) ||
          byText(a.rank, b.rank)
        : sort === "oldest"
          ? b.oldest - a.oldest
          : 0) ||
      a.name.localeCompare(b.name) ||
      byText(a.rank, b.rank),
  );
}

export interface SpotFacts {
  readonly state: PlaceState;
  /** Taken positions: also those kept for a pallet that is not there yet. */
  readonly used: number;
  readonly room: number;
  /** Days; -1 when it is empty. */
  readonly oldest: number;
}
export const spotFacts = (state: PlaceState, now: number): SpotFacts => ({
  state,
  used: state.seats.length,
  room: roomFor(fitOf(state.place, state.settings)),
  oldest: state.seats.reduce(
    (most, { pallet }) => Math.max(most, daysInStock(pallet.since, now)),
    -1,
  ),
});
/** Positions somebody could still use. */
export const freeOf = ({ state, used, room }: SpotFacts) =>
  state.settings.closed === undefined ? Math.max(0, room - used) : 0;
const share = ({ used, room }: SpotFacts) => (room ? used / room : 0);

export function spotRows(
  states: readonly PlaceState[],
  now: number,
  sort: SortOf<"spots">,
): SpotFacts[] {
  const rows = states.map((state) => spotFacts(state, now));
  // The order of the plan stays where two are the same.
  switch (sort) {
    case "plan":
      return rows;
    case "room":
      return rows.sort((a, b) => freeOf(b) - freeOf(a));
    case "fullest":
      return rows.sort((a, b) => share(b) - share(a));
    case "oldest":
      return rows.sort((a, b) => b.oldest - a.oldest);
  }
}

/** Spots, pallets and room of some places, as one line. */
export function totalsOf(rows: Iterable<SpotFacts>) {
  let spots = 0;
  let used = 0;
  let pallets = 0;
  let room = 0;
  let free = 0;
  let inUse = 0;
  for (const row of rows) {
    spots++;
    used += row.used;
    room += row.room;
    free += freeOf(row);
    if (row.used) inUse++;
    // A pallet that will move here still stands, and counts, somewhere else.
    for (const { state } of row.state.seats) if (state !== "target") pallets++;
  }
  return {
    spots,
    pallets,
    used,
    room,
    free,
    inUse,
    percent: room ? Math.round((used / room) * 100) : 0,
  };
}
