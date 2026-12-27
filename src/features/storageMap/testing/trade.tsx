/**
 * A small building for the tests of the pages in `trade/`: the real desk,
 * address and board around them, without a map and without a server.
 */
import { act, screen } from "@testing-library/react";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import type * as ConvexReact from "@/lib/convex/react";
import { getFunctionName } from "convex/server";
import { NextIntlClientProvider } from "next-intl";
import {
  useLayoutEffect,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { afterEach, beforeEach, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import type * as Workspace from "@/components/providers/WorkspaceProvider";
import { messagesFor } from "@/i18n/messages";
import { pickRouteScopeMessages } from "@/i18n/RouteMessages";
import { DEFAULT_TIME_ZONE, type AppLocale } from "@/i18n/routing";
import { trackAppHistory } from "@/lib/browser/appHistory";
import type {
  DeliveryNote,
  ShipmentPage,
  StockBuilding,
  StockLayout,
  StockMarks,
  StockPart,
  StockUnplaced,
} from "@/lib/convex/stockApi";
import type {
  BoardPallet,
  BoardPlace,
  BoardProduct,
} from "../../../../convex/model/stock/board";
import {
  DEFAULT_STOCK_SETTINGS,
  type StockRules,
} from "../../../../convex/model/stock/settings";
import { withFlow } from "./withFlow";
import { boardAssembler } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import {
  DeskProvider,
  useDesk,
  useMergedLayer,
  type Desk,
} from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { DESK_PAGES, type TradePage } from "../desk/pages";
import { useDeskPage } from "../desk/useDeskPage";
import { TradePages } from "../trade/TradePages";

type Reference = Parameters<typeof getFunctionName>[0];
type Args = Record<string, unknown>;

/** What the server answers now. A change reaches the open page at once. */
const server = vi.hoisted(() => {
  const answers = new Map<string, (args: Args) => unknown>();
  const given = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  return {
    answers,
    clear() {
      answers.clear();
      given.clear();
    },
    changed: () => listeners.forEach((listener) => listener()),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The same answer stays the same object, as with Convex. */
    read(name: string, args: Args) {
      const key = `${name} ${JSON.stringify(args)}`;
      const value = answers.get(name)?.(args);
      const before = given.get(key);
      if (JSON.stringify(before) === JSON.stringify(value)) return before;
      given.set(key, value);
      return value;
    },
  };
});
vi.mock("convex/react", async (importOriginal) => {
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  const read = (query: Reference, args: Args | "skip" = {}) =>
    args === "skip" ? undefined : server.read(getFunctionName(query), args);
  const useAnswers = <T,>(select: () => T) =>
    useSyncExternalStore(server.subscribe, () => JSON.stringify(select())) &&
    select();
  return {
    ...(await importOriginal<typeof ConvexReact>()),
    useMutation: getTestMutation,
    useQuery: (query: Reference, args?: Args | "skip") =>
      useAnswers(() => read(query, args)),
    useQueries: (requests: Record<string, { query: Reference; args: Args }>) =>
      useAnswers(() =>
        Object.fromEntries(
          Object.entries(requests).map(([key, { query, args }]) => [
            key,
            read(query, args),
          ]),
        ),
      ),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/storage-map",
}));
vi.mock("@/components/providers/WorkspaceProvider", async (original) => {
  const { NAVIGATION_PERMISSION } =
    await import("../../../../convex/model/authorization/navigationPermissions");
  return {
    ...(await original<typeof Workspace>()),
    useWorkspace: () => ({
      organization: { id: "o1", name: "Siam Industrial" },
      navigationPermissions: [NAVIGATION_PERMISSION.customers],
    }),
  };
});

export const TODAY = "2027-01-10";
const NOW = Date.parse(`${TODAY}T03:00:00Z`);
const DAY = 86_400_000;
export const EVERYTHING = [
  "stock.plan",
  "stock.goods.handle",
  "stock.pallets.move",
  "stock.approve",
];

const place = (code: string, over: Partial<BoardPlace> = {}): BoardPlace => ({
  id: `id-${code}`,
  zoneId: `zone-${code}`,
  positionId: "",
  code,
  group: "A",
  floor: 1,
  x: 0,
  y: 0,
  w: 1_300,
  d: 1_200,
  z: 0,
  h: 4_000,
  level: 0,
  bay: "",
  load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
  condition: "",
  ...over,
});
/** A1 holds two pallets on top of each other; OUT is where trucks load. */
const PLACES = [
  place("A1"),
  place("A2", { x: 3_000 }),
  place("A3", { x: 6_000 }),
  place("OUT", { x: 9_000, w: 5_000, use: "out" }),
];
const PRODUCTS: readonly BoardProduct[] = [
  {
    id: "film",
    sku: "F-1",
    name: "Stretch film",
    unit: "rolls",
    condition: "",
    perPallet: 40,
  },
  {
    id: "tea",
    sku: "T-1",
    name: "Green tea",
    unit: "boxes",
    condition: "",
    shelfLifeDays: 300,
    perPallet: 80,
  },
  // Counted one by one. The others can be split.
  {
    id: "cup",
    sku: "C-1",
    name: "Paper cups",
    unit: "PCS",
    condition: "",
    perPallet: 500,
  },
];

export interface Standing extends Partial<BoardPallet> {
  readonly id: string;
  readonly on: string;
  readonly level?: number;
  /** The code of the spot it is planned to go to. */
  readonly to?: string;
}
export const STANDING: readonly Standing[] = [
  { id: "1", on: "A1" },
  { id: "2", on: "A1", level: 1 },
  { id: "3", on: "A2", since: NOW - 9 * DAY },
  { id: "4", on: "A3", productId: "tea", hold: "WET" },
];
export interface World {
  readonly standing?: readonly Standing[];
  /** Pallets in the parts of the stock that are not here yet. */
  readonly coming?: readonly string[];
  readonly rules?: Partial<StockRules>;
}

const boards = boardAssembler();
function boardOf({ standing: all = STANDING, coming, rules }: World): Board {
  const standing = all.filter(({ id }) => !coming?.includes(id));
  const layout = {
    places: PLACES,
    floors: [{ n: 1, x: 0, y: 0, z: 0, w: 20_000, d: 8_000, h: 5_000 }],
    areas: [],
    racks: [],
    signs: [],
  } as unknown as StockLayout;
  const hold = (id: string, code: string, level: number, stored: boolean) => ({
    id: `${stored ? "hold" : "target"}-${id}`,
    palletId: id,
    zoneId: `zone-${code}`,
    stored,
    slot: { c: 0, l: level },
  });
  const part = {
    holds: standing.flatMap(({ id, on, level = 0, to }) => [
      hold(id, on, level, true),
      ...(to === undefined ? [] : [hold(id, to, 0, false)]),
    ]),
    pallets: standing.map(({ id, on: _on, level: _level, to, ...over }) => ({
      id,
      code: `P-00000${id}`,
      productId: "film",
      lot: "",
      pieces: 40,
      w: 1_100,
      d: 1_000,
      h: 1_400,
      since: NOW - 5 * DAY,
      rev: 1,
      holdId: `hold-${id}`,
      ...(to === undefined ? {} : { move: "planned" }),
      ...over,
    })),
  } as unknown as StockPart;
  const marks = {
    settings: [],
    counting: [],
    problems: [],
  } as unknown as StockMarks;
  return {
    layout,
    stock: {
      ...boards(layout, [part], marks),
      loading: coming !== undefined,
    },
    marks,
    unplaced: {
      waiting: [],
      missing: [],
      countedElsewhere: [],
      truncated: false,
    } as StockUnplaced,
    rules: withFlow({
      ...DEFAULT_STOCK_SETTINGS,
      sheets: true,
      waitPlaces: 9,
      scanLabels: false,
      fullPercent: 95,
      oldDays: 90,
      ...rules,
    }),
    products: new Map(PRODUCTS.map((product) => [product.id, product])),
    productsLoading: false,
  };
}

export const FILM = {
  productId: "film",
  sku: "F-1",
  name: "Stretch film",
  unit: "rolls",
};
const SOMCHAI = { id: "u1", name: "Somchai" };
type Booked = ShipmentPage["pallets"][number];
export const booked = (
  id: string,
  spot: string,
  over: Partial<Booked> = {},
): Booked =>
  ({
    id,
    code: `P-00000${id}`,
    product: FILM,
    lot: "",
    expiresOn: null,
    hold: null,
    pieces: 40,
    onPallet: 40,
    part: false,
    byHand: false,
    loadedAt: null,
    loadedBy: null,
    move: null,
    onTop: null,
    inWaitingArea: spot === "OUT",
    locationId: `id-${spot}`,
    place: spot,
    floor: 1,
    turn: 0,
    c: 0,
    l: 0,
    ...over,
  }) as Booked;
export const shipment = (over: Partial<ShipmentPage> = {}): ShipmentPage =>
  ({
    id: "s1",
    buildingId: "b1",
    number: "S-000101",
    status: "PLANNED",
    to: { kind: "CUSTOMER", name: "Baan Coffee" },
    leavesOn: TODAY,
    reference: null,
    late: false,
    lines: [{ product: FILM, unit: "PALLETS", quantity: 2 }],
    short: [],
    pieces: 80,
    loaded: 0,
    pallets: [booked("3", "A2"), booked("2", "A1", { l: 1 })],
    sent: [],
    by: SOMCHAI,
    createdAt: NOW - DAY,
    rev: 1,
    ...over,
  }) as ShipmentPage;
export const dispatch = (over: Partial<DeliveryNote> = {}): DeliveryNote =>
  ({
    id: "d1",
    shipmentId: "s1",
    number: "S-000101",
    building: { id: "b1", name: "Hall 1" },
    to: { kind: "CUSTOMER", name: "Baan Coffee" },
    site: null,
    reference: null,
    sentAt: NOW - DAY,
    by: SOMCHAI,
    undone: false,
    said: null,
    can: false,
    must: false,
    pallets: [
      {
        id: "8",
        code: "P-000008",
        product: FILM,
        lot: "",
        pieces: 40,
        returned: 0,
        missing: 0,
        back: 0,
      },
      {
        id: "9",
        code: "P-000009",
        product: FILM,
        lot: "",
        pieces: 40,
        returned: 30,
        missing: 0,
        back: 0,
      },
    ],
    pieces: 80,
    ...over,
  }) as DeliveryNote;
export const transfer = (over: object = {}) => ({
  id: "t1",
  number: "T-000021",
  from: { id: "b2", name: "Hall 2" },
  to: { id: "b1", name: "Hall 1" },
  reference: null,
  sentAt: NOW - DAY,
  by: SOMCHAI,
  pallets: ["6", "7"].map((id) => ({
    id,
    code: `P-00000${id}`,
    product: FILM,
    lot: "",
    expiresOn: null,
    pieces: 40,
  })),
  pieces: 80,
  ...over,
});

const answer = (value: unknown) => ({ ok: true, requestId: "r1", value });
/** Answers a query, also while a page is open. */
export function serve(
  reference: Reference,
  value: object | null | ((args: Args) => unknown),
) {
  server.answers.set(getFunctionName(reference), (args) =>
    answer(typeof value === "function" ? value(args) : value),
  );
  act(() => server.changed());
}
/** The query is refused, as for somebody without the right. */
export function deny(reference: Reference, requestId: string) {
  server.answers.set(getFunctionName(reference), () => ({
    ok: false,
    requestId,
  }));
  act(() => server.changed());
}
export const written = (over: object = {}) =>
  answer({ written: true, documentId: "s1", historyId: "h1", ...over });
export const refusal = (code: string, values: object = {}, field?: string) =>
  answer({
    written: false,
    error: { code, values, ...(field === undefined ? {} : { field }) },
  });
/** Hears what a command is asked, without the number of the request. */
export function command(
  reference: Reference,
  reply: unknown | ((content: Args) => unknown) = written(),
) {
  const heard = vi.fn((content: Args): unknown =>
    typeof reply === "function" ? reply(content) : reply,
  );
  registerTestMutation(reference, async (args: Args) => {
    const { requestId: _, ...content } = args;
    return heard(content);
  });
  return heard;
}

let desk: Desk;
let layer: MapLayer;
function Probe() {
  const current = useDesk();
  const merged = useMergedLayer();
  // Read by the tests between renders, never by the page.
  useLayoutEffect(() => {
    desk = current;
    layer = merged;
  });
  const { page, message, building } = current;
  return (
    <>
      <p data-testid="message">{message?.text}</p>
      <p data-testid="page">
        {[building.id, page.at, page.id, page.tab].filter(Boolean).join("/")}
      </p>
      {(DESK_PAGES.trade as readonly string[]).includes(page.at) ? (
        <TradePages
          key={`${page.at}/${page.id ?? ""}`}
          page={{ ...page, at: page.at as TradePage }}
        />
      ) : null}
    </>
  );
}

const BUILDINGS = [
  { id: "b1", code: "H1", name: "Hall 1" },
  { id: "b2", code: "H2", name: "Hall 2" },
] as unknown as readonly StockBuilding[];
let board: Board;
/** The stock changes while a page is open. */
export function changeWorld(world: World) {
  board = boardOf(world);
  act(() => server.changed());
}
function Building() {
  const navigation = useDeskPage();
  const live = useSyncExternalStore(server.subscribe, () => board);
  return (
    <DeskProvider
      warehouseId="w1"
      building={
        BUILDINGS.find(({ id }) => id === navigation.buildingId) ??
        BUILDINGS[0]!
      }
      buildings={BUILDINGS}
      board={live}
      navigation={navigation}
      today={TODAY}
      now={NOW}
    >
      <Probe />
    </DeskProvider>
  );
}

/** Opens a page such as "load/s1" or "io//out", as a link does. */
export function openPage(
  page: string,
  {
    world = {},
    picked = [],
    locale = "en",
    rights = EVERYTHING,
  }: {
    readonly world?: World;
    readonly picked?: readonly string[];
    readonly locale?: AppLocale;
    readonly rights?: readonly string[];
  } = {},
) {
  const [at = "", id, tab] = page.split("/");
  board = boardOf(world);
  const query = new URLSearchParams({ at: "todo" });
  window.history.pushState({}, "", `/${locale}/storage-map?${query}`);
  const view = renderWithIntl(
    <NextIntlClientProvider
      locale={locale}
      timeZone={DEFAULT_TIME_ZONE}
      messages={pickRouteScopeMessages(
        messagesFor(locale),
        "(desktop)/storage-map",
      )}
      onError={(error) => {
        throw error;
      }}
    >
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes: rights }}>
        <NavigationGuardProvider>
          <Building />
        </NavigationGuardProvider>
      </EffectiveGrantsProvider>
    </NextIntlClientProvider>,
    { locale },
  );
  act(() => desk.setPicked(new Set(picked)));
  act(() =>
    desk.open({
      at: at as TradePage,
      ...(id ? { id } : {}),
      ...(tab ? { tab } : {}),
    }),
  );
  return view;
}
export const now = {
  desk: () => desk,
  layer: () => layer,
  page: () => screen.getByTestId("page").textContent,
  message: () => screen.getByTestId("message").textContent,
};

/** Call it once in a test file. */
export function setUpTrade() {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    server.clear();
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en");
    stop = trackAppHistory();
  });
  afterEach(() => stop?.());
}
