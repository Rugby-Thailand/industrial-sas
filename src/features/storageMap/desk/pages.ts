/**
 * The pages of the panel beside the map. The open one is in the address, so a
 * reload, a link and the Back key all find it. Each page belongs to the part
 * of the feature that draws it. `id` and `tab` mean what stands behind the
 * name; a page that works with several pallets or spots takes `desk.picked`
 * or `desk.chosen` instead of an id.
 */
export const DESK_PAGES = {
  /** Spots, pallets and what has to be done (`work/`). */
  work: [
    "todo", // tab: which kind of work
    "stock", // tab: products, lots or spots
    "results", // what the search box found
    "spot", // id: place
    "spots", // chosen
    "pallet", // id: pallet
    "limits", // id: place, or chosen
    "problem", // id: pallet or place, tab: "pallet" or "spot"
    "settle", // id: problem
  ],
  /** Where pallets go, and what changes a pallet (`placing/`). */
  placing: [
    "put", // picked pallets that wait; id: the place to start with
    "move", // picked pallets that stand somewhere; id: the place to start with
    "place", // id: place; the pallets kept for it or moving to it have arrived
    "fill", // id: place; what could be put there
    "batch", // picked, or everything that waits
    "tidy",
    "addPallets", // id: product, tab: the place they go to
    "size", // picked pallets without a size
    "pieces", // id: pallet
    "correct", // id: pallet
    "setLot", // picked, of one product; id: the product, to pick them there
    "hold", // picked, or id: lot with tab "lot"; tab "release" lets them go
    "takeOut", // picked
    "found", // id: a missing pallet
  ],
  /** What leaves, and goods between buildings (`trade/`). */
  trade: [
    "io", // tab: in or out
    "ship", // id: the shipment to change; else picked, or tab: product
    "shipment", // id: a planned shipment
    "load", // id: a planned shipment
    "sent", // id: what left (dispatch)
    "comeBack", // id: what left (dispatch)
    "arrive", // id: transfer
  ],
  /** What comes in, products and lots (`goods/`). */
  goods: [
    "delivery", // id: delivery
    "expect", // id: the delivery to change; tab: product
    "receive", // id: delivery
    "kept", // id: goods kept apart
    "order", // id: product
    "low",
    "product", // id: product
    "productSettings", // id: product
    "minimum", // id: product
    "lot", // id: lot
    "lotEdit", // id: lot
    "expired",
  ],
  /** Counting, import and labels (`counting/`). */
  counting: [
    "counts",
    "countStart", // chosen; id: product
    "count", // id: count, tab: the place
    "countReview", // id: count
    "import",
    "labels", // tab: spots, strips or pallets; chosen or picked
  ],
  /** Reports and settings (`office/`). */
  office: [
    "reports", // tab: history, value, losses or flow
    "entry", // id: one change
    "settings",
    "setup",
    "measures", // id: layout
    "layouts",
    "summary",
  ],
} as const;

export type WorkPage = (typeof DESK_PAGES.work)[number];
export type PlacingPage = (typeof DESK_PAGES.placing)[number];
export type TradePage = (typeof DESK_PAGES.trade)[number];
export type GoodsPage = (typeof DESK_PAGES.goods)[number];
export type CountingPage = (typeof DESK_PAGES.counting)[number];
export type OfficePage = (typeof DESK_PAGES.office)[number];
type DeskPageName = (typeof DESK_PAGES)[keyof typeof DESK_PAGES][number];

/** The five tabs. They have no page above them. */
export const DESK_TABS = ["todo", "stock", "io", "counts", "reports"] as const;
export type DeskTab = (typeof DESK_TABS)[number];

export interface DeskPage {
  readonly at: DeskPageName;
  /** The record it shows: a place, pallet, shipment, product and so on. */
  readonly id?: string | undefined;
  /** Which part of the page is open. */
  readonly tab?: string | undefined;
}
export const HOME: DeskPage = { at: "todo" };

/** Forms: on a phone they get more room than the map does. */
const FORMS: ReadonlySet<DeskPageName> = new Set<DeskPageName>([
  "limits",
  "problem",
  "settle",
  "addPallets",
  "size",
  "pieces",
  "correct",
  "setLot",
  "hold",
  "takeOut",
  "ship",
  "comeBack",
  "expect",
  "receive",
  "kept",
  "order",
  "productSettings",
  "minimum",
  "lotEdit",
  "countStart",
  "countReview",
  "import",
  "labels",
  "settings",
  "setup",
  "measures",
  "layouts",
  "summary",
]);
export const isForm = (page: DeskPage) => FORMS.has(page.at);

const NAMES: ReadonlySet<string> = new Set(Object.values(DESK_PAGES).flat());
export const isTab = (page: DeskPage) =>
  (DESK_TABS as readonly string[]).includes(page.at);

export const samePage = (a: DeskPage, b: DeskPage) =>
  a.at === b.at && a.id === b.id && a.tab === b.tab;

export function readPage(query: URLSearchParams): DeskPage {
  const at = query.get("at");
  if (at === null || !NAMES.has(at)) return HOME;
  const id = query.get("id");
  const tab = query.get("tab");
  return {
    at: at as DeskPageName,
    ...(id ? { id } : {}),
    ...(tab ? { tab } : {}),
  };
}

export function writePage(query: URLSearchParams, page: DeskPage) {
  for (const key of ["at", "id", "tab"] as const) {
    const value = page[key];
    if (value === undefined || (key === "at" && samePage(page, HOME)))
      query.delete(key);
    else query.set(key, value);
  }
}
