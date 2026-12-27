/**
 * A small building for the tests of the pages in `goods/`: the real desk,
 * address and board around them, without a map and without a server.
 */
import { act, cleanup, screen } from "@testing-library/react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { getFunctionName } from "convex/server";
import { useLayoutEffect, useState, type ComponentProps } from "react";
import { afterEach, beforeEach, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import type { AppLocale } from "@/i18n/routing";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { ConvexProvider, type ConvexReactClient } from "@/lib/convex/react";
import type {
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
  Seat,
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
import { DESK_PAGES, type GoodsPage } from "../desk/pages";
import { useDeskPage } from "../desk/useDeskPage";
import { GoodsPages } from "../goods/GoodsPages";

type Query = (args: Record<string, unknown>) => unknown;
const queries = vi.hoisted(() => new Map<string, Query>());

// The set-up of all tests answers `useQuery` from a short list of its own.
vi.mock("@/lib/convex/useQuery", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  return {
    useQuery: (reference: never, args: Record<string, unknown>) =>
      queries.get(nameOf(reference))?.(args),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/storage-map",
}));

const TODAY = "2027-01-10";
const NOW = Date.parse(`${TODAY}T03:00:00Z`);
const DAY = 86_400_000;
export const LEAD = [
  "stock.pallets.move",
  "stock.goods.handle",
  "stock.plan",
  "stock.approve",
  "stock.places",
  "stock.costs",
];

/** Two positions, two high: room for four pallets of 1.1 × 1 × 1.4 m. */
export const place = (
  code: string,
  over: Partial<BoardPlace> = {},
): BoardPlace => ({
  id: `id-${code}`,
  zoneId: `zone-${code}`,
  positionId: "",
  code,
  group: "A",
  floor: 1,
  x: 0,
  y: 0,
  w: 2_600,
  d: 1_200,
  z: 0,
  h: 3_000,
  level: 0,
  bay: "",
  load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
  condition: "",
  ...over,
});
export const pallet = (
  id: string,
  over: Partial<BoardPallet> = {},
): BoardPallet => ({
  id,
  code: `P-${id}`,
  productId: "film",
  lot: "",
  pieces: 100,
  w: 1_100,
  d: 1_000,
  h: 1_400,
  since: NOW - 5 * DAY,
  rev: 1,
  ...over,
});

interface Standing {
  readonly pallet: BoardPallet;
  readonly on: string;
  readonly seat?: Seat;
  readonly state?: "stored" | "reserved";
  /** The code of the spot it moves to. */
  readonly to?: string;
}
/** A pallet on a spot: the first position on the floor unless told. */
export const on = (
  spot: string,
  item: BoardPallet,
  more: Omit<Standing, "pallet" | "on"> = {},
): Standing => ({ pallet: item, on: spot, ...more });

export interface World {
  readonly places?: readonly BoardPlace[];
  readonly standing?: readonly Standing[];
  readonly waiting?: readonly BoardPallet[];
  readonly missing?: readonly (BoardPallet & {
    readonly lastPlaceId?: string;
  })[];
  readonly products?: readonly BoardProduct[];
  readonly rules?: Partial<StockRules>;
  /** Codes of closed spots, with the reason. */
  readonly closed?: Readonly<Record<string, string>>;
  readonly counting?: readonly string[];
  /** The stock, or the pallets without a spot, are still being read. */
  readonly loading?: "stock" | "unplaced";
}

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
    condition: "DRY",
    shelfLifeDays: 300,
    perPallet: 80,
    size: [1_200, 800, 1_500],
    supplier: "Doi Tea",
  },
];

const boards = boardAssembler();
function boardOf(world: World): Board {
  const { places = [place("A1"), place("A2")], standing = [] } = world;
  const layout = { places, floors: [{ n: 1 }] } as unknown as StockLayout;
  const holdOf = (item: Standing) => ({
    id: `hold-${item.pallet.id}`,
    palletId: item.pallet.id,
    zoneId: `zone-${item.on}`,
    stored: item.state !== "reserved",
    slot: item.seat ?? { c: 0, l: 0 },
  });
  const part = {
    holds: standing.flatMap((item, i) => [
      holdOf(item),
      ...(item.to === undefined
        ? []
        : [
            {
              ...holdOf(item),
              id: `target-${item.pallet.id}`,
              zoneId: `zone-${item.to}`,
              stored: false,
              slot: { c: i % 2, l: 0 },
            },
          ]),
    ]),
    pallets: standing.map((item) => ({
      ...item.pallet,
      holdId: `hold-${item.pallet.id}`,
      ...(item.to === undefined ? {} : { move: "planned" }),
    })),
  } as unknown as StockPart;
  const marks = {
    settings: Object.entries(world.closed ?? {}).map(([code, closed]) => ({
      placeId: `id-${code}`,
      closed,
    })),
    counting: (world.counting ?? []).map((code) => ({
      placeId: `id-${code}`,
      still: true,
    })),
    problems: [],
  } as unknown as StockMarks;
  return {
    layout,
    stock: {
      ...boards(layout, [part], marks),
      loading: world.loading === "stock",
    },
    unplacedLoading: world.loading === "unplaced",
    marks,
    unplaced: {
      waiting: world.waiting ?? [],
      missing: world.missing ?? [],
      countedElsewhere: [],
      truncated: false,
    } as unknown as StockUnplaced,
    rules: withFlow({
      ...DEFAULT_STOCK_SETTINGS,
      sheets: true,
      waitPlaces: 9,
      scanLabels: false,
      fullPercent: 95,
      oldDays: 90,
      ...world.rules,
    }),
    products: new Map(
      (world.products ?? PRODUCTS).map((product) => [product.id, product]),
    ),
    productsLoading: false,
  };
}

/** What a query answers. */
export const answer = (value: unknown) => ({
  ok: true,
  requestId: "r1",
  value,
});
/** What a stock command answers when it worked. */
export const written = (more: Readonly<Record<string, unknown>> = {}) =>
  answer({ written: true, documentId: "d1", historyId: "h1", ...more });
export const refusal = (
  code: string,
  values: Readonly<Record<string, string | number>> = {},
  field?: string,
) => ({
  ok: true,
  requestId: "r1",
  value: {
    written: false,
    error: { code, values, ...(field === undefined ? {} : { field }) },
  },
});
/** Hears what a command is asked, without the number of the request. */
export function command(
  reference: Parameters<typeof registerTestMutation>[0],
  reply: unknown = written(),
) {
  const heard = vi.fn<(content: Record<string, unknown>) => unknown>(
    () => reply,
  );
  registerTestMutation(reference, (args: Record<string, unknown>) => {
    const { requestId: _, ...content } = args;
    return Promise.resolve(heard(content));
  });
  return heard;
}

export const query = (
  reference: Parameters<typeof getFunctionName>[0],
  reply: Query,
) => void queries.set(getFunctionName(reference), reply);
const client = {
  query: async (reference: never, args: Record<string, unknown>) =>
    queries.get(getFunctionName(reference))?.(args),
  watchQuery: (reference: never, args: Record<string, unknown>) => ({
    onUpdate: () => () => {},
    localQueryResult: () => queries.get(getFunctionName(reference))?.(args),
    journal: () => undefined,
  }),
} as unknown as ConvexReactClient;

const BUILDINGS = [
  { id: "b1", name: "Hall 1" },
  { id: "b2", name: "Hall 2" },
] as unknown as readonly StockBuilding[];

let desk: Desk;
let layer: MapLayer;
let change: (world: World) => void;

function Probe() {
  const current = useDesk();
  const merged = useMergedLayer();
  // Read by the tests between renders, never by the page.
  useLayoutEffect(() => {
    desk = current;
    layer = merged;
  });
  const { page, message } = current;
  return (
    <>
      <p data-testid="message">{message?.text}</p>
      <p data-testid="page">
        {[page.at, page.id, page.tab].filter(Boolean).join("/")}
      </p>
      {(DESK_PAGES.goods as readonly string[]).includes(page.at) ? (
        <GoodsPages
          key={`${page.at}/${page.id ?? ""}`}
          page={{ ...page, at: page.at as GoodsPage }}
        />
      ) : null}
    </>
  );
}

function Building({ first }: { readonly first: World }) {
  const [board, setBoard] = useState(() => boardOf(first));
  const navigation = useDeskPage();
  useLayoutEffect(() => {
    change = (world) => setBoard(boardOf(world));
  }, []);
  return (
    <DeskProvider
      warehouseId="w1"
      building={BUILDINGS[0]!}
      buildings={BUILDINGS}
      board={board}
      navigation={navigation}
      today={TODAY}
      now={NOW}
    >
      <Probe />
    </DeskProvider>
  );
}

/**
 * Opens a page of the panel, such as "low", "receive/d1" or "expect//film".
 * The page before it is To do.
 */
export function openPage(
  page: string,
  world: World = {},
  {
    locale = "en",
    grants = LEAD,
  }: {
    readonly locale?: AppLocale;
    readonly grants?: readonly string[];
  } = {},
) {
  window.history.pushState({}, "", `/${locale}/storage-map`);
  const view = renderWithIntl(
    <ConvexProvider client={client}>
      <EffectiveGrantsProvider value={{ ready: true, grantedCodes: grants }}>
        <NavigationGuardProvider>
          <Building first={world} />
        </NavigationGuardProvider>
      </EffectiveGrantsProvider>
    </ConvexProvider>,
    { locale },
  );
  const [at, id, tab] = page.split("/") as [GoodsPage, string?, string?];
  act(() => {
    desk.open({ at, ...(id ? { id } : {}), ...(tab ? { tab } : {}) });
  });
  return view;
}
/** The desk, the map and the stock around the open page. */
export const now = {
  desk: () => desk,
  layer: () => layer,
  page: () => screen.getByTestId("page").textContent,
  message: () => screen.getByTestId("message").textContent,
  /** Somebody else changed the stock. */
  change: (world: World) => act(() => change(world)),
};

/** Call it once in a test file. */
export function setUpGoods() {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    queries.clear();
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en");
    stop = trackAppHistory();
  });
  afterEach(() => {
    cleanup();
    stop?.();
  });
}

const BY = { id: "u1", name: "Nok" };
export const FILM = {
  productId: "film",
  sku: "F-1",
  name: "Stretch film",
  unit: "rolls",
};
const TEA = {
  productId: "tea",
  sku: "T-1",
  name: "Green tea",
  unit: "boxes",
};

/** 100 film without dates and 160 tea with one, from Doi Tea. */
export const delivery = (over: Readonly<Record<string, unknown>> = {}) => ({
  id: "d1",
  rev: 7,
  buildingId: "b1",
  building: { id: "b1", name: "Hall 1" },
  number: "D-1",
  status: "EXPECTED",
  supplierName: "Doi Tea",
  supplierId: null,
  expectedOn: TODAY,
  late: false,
  reference: "PO-9",
  purchaseOrderId: null,
  note: null,
  closedReason: null,
  by: BY,
  lines: [
    {
      product: FILM,
      quantity: 100,
      received: 0,
      refused: 0,
      due: 100,
      suggested: { piecesPerPallet: 40, lot: "SF-1", expiresOn: null },
    },
    {
      product: TEA,
      quantity: 160,
      received: 0,
      refused: 0,
      due: 160,
      suggested: { piecesPerPallet: 80, lot: "GT-1", expiresOn: "2027-11-06" },
    },
  ],
  came: [],
  ...over,
});

const share = (pallets = 0, pieces = 0) => ({ pallets, pieces });
const shares = {
  ...share(3, 120),
  free: share(2, 80),
  booked: share(1, 40),
  onHold: share(),
  expired: share(),
  waiting: share(),
  notMeasured: share(),
};
/** 120 film here with at least 200 wanted. */
export const product = (over: Readonly<Record<string, unknown>> = {}) => ({
  product: FILM,
  condition: "",
  settings: {
    piecesPerPallet: 40,
    size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_400 },
    shelfLifeDays: null,
    supplierName: "Siam Film",
    supplierId: null,
    unitCost: 12.5,
  },
  here: shares,
  buildings: [
    { id: "b1", name: "Hall 1", ...shares },
    { id: "b2", name: "Hall 2", ...shares },
  ],
  onTheWay: share(),
  lots: [
    { id: "l1", code: "SF-1", expiresOn: null, since: NOW, ...share(3, 120) },
  ],
  minimum: { least: 200, orderUpTo: 400 },
  usePerDay: 4,
  lastsDays: 30,
  coming: 0,
  wanted: 280,
  shipments: [],
  more: false,
  ...over,
});

/** Tea in two buildings; `held` pallets of it are on hold here. */
export const lot = (over: Readonly<Record<string, unknown>> = {}) => ({
  id: "l1",
  code: "GT-1",
  product: TEA,
  receivedOn: "2026-12-01",
  expiresOn: "2027-06-01",
  supplierName: "Doi Tea",
  supplierLot: null,
  unitCost: 20,
  expired: false,
  pallets: [
    lotPallet("t1"),
    lotPallet("t2"),
    lotPallet("t3", { building: { id: "b2", name: "Hall 2" } }),
  ],
  left: 240,
  value: 4_800,
  gone: [],
  goneMore: false,
  by: BY,
  subject: "l1",
  ...over,
});
export const lotPallet = (
  id: string,
  over: Readonly<Record<string, unknown>> = {},
) => ({
  id,
  code: `P-${id}`,
  pieces: 80,
  expiresOn: "2027-06-01",
  building: { id: "b1", name: "Hall 1" },
  onTheWay: false,
  stored: true,
  locationId: null,
  place: null,
  hold: null,
  shipmentId: null,
  ...over,
});
