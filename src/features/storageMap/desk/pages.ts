/**
 * The pages of the panel beside the map. The open one is in the address, so a
 * reload, a link and the Back key all find it. Each page belongs to the part
 * of the feature that draws it.
 */
export const DESK_PAGES = {
  /** Spots, pallets and moving them (`work/`). */
  work: [
    "todo",
    "stock",
    "results",
    "spot",
    "spots",
    "pallet",
    "put",
    "move",
    "place",
    "batch",
    "tidy",
    "addPallets",
    "size",
    "pieces",
    "correct",
    "hold",
    "takeOut",
    "found",
    "limits",
    "problem",
    "settle",
  ],
  /** Shipments, deliveries, returns, products and lots (`trade/`). */
  trade: [
    "io",
    "shipment",
    "ship",
    "load",
    "dispatch",
    "comeBack",
    "delivery",
    "expect",
    "receive",
    "arrive",
    "kept",
    "low",
    "product",
    "productSettings",
    "minimum",
    "lot",
    "lotEdit",
    "expired",
  ],
  /** Counting, reports, settings, import and paper (`office/`). */
  office: [
    "counts",
    "countStart",
    "count",
    "countReview",
    "reports",
    "entry",
    "settings",
    "setup",
    "measures",
    "import",
    "summary",
    "labels",
  ],
} as const;

export type WorkPage = (typeof DESK_PAGES.work)[number];
export type TradePage = (typeof DESK_PAGES.trade)[number];
export type OfficePage = (typeof DESK_PAGES.office)[number];
export type DeskPageName = WorkPage | TradePage | OfficePage;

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
  "addPallets",
  "size",
  "pieces",
  "correct",
  "hold",
  "takeOut",
  "problem",
  "settle",
  "ship",
  "dispatch",
  "comeBack",
  "expect",
  "receive",
  "productSettings",
  "lotEdit",
  "countStart",
  "countReview",
  "settings",
  "measures",
  "import",
  "labels",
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
