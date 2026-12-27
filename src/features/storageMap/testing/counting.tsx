/**
 * A small building for the tests of the pages in `counting/`: the real desk,
 * address and board around them, without a map and without a server.
 */
import { act, cleanup, screen } from "@testing-library/react";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { getFunctionName } from "convex/server";
import {
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { afterEach, beforeEach, vi } from "vitest";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import type { AppLocale } from "@/i18n/routing";
import { trackAppHistory } from "@/lib/browser/appHistory";
import type * as ConvexReact from "@/lib/convex/react";
import type {
  CountPage,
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
import { CountingPages } from "../counting/CountingPages";
import { boardAssembler, partsOf } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import {
  DeskProvider,
  useDesk,
  useMergedLayer,
  type Desk,
} from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { DESK_PAGES, type CountingPage } from "../desk/pages";
import { useDeskPage } from "../desk/useDeskPage";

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
  const convex = {
    query: async (query: Reference, args: Args) => read(query, args),
  };
  return {
    ...(await importOriginal<typeof ConvexReact>()),
    useConvex: () => convex,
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

const TODAY = "2027-01-10";
const NOW = Date.parse(`${TODAY}T03:00:00Z`);
const DAY = 86_400_000;
export const COUNTER = ["stock.count"];
const LEAD = [...COUNTER, "stock.approve"];

const place = (
  code: string,
  x: number,
  over: Partial<BoardPlace> = {},
): BoardPlace => ({
  id: `id-${code}`,
  zoneId: `zone-${code}`,
  positionId: "",
  code,
  group: "A",
  floor: 1,
  x,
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
/** Each holds two pallets on top of each other. A3 is empty at first. */
const PLACES = [
  place("A1", 0),
  place("A2", 3_000),
  place("A3", 6_000),
  place("B1", 9_000, { group: "B" }),
];
const PRODUCTS: readonly BoardProduct[] = [
  { id: "film", sku: "F-1", name: "Stretch film", unit: "rolls" },
  { id: "tea", sku: "T-1", name: "Green tea", unit: "boxes" },
].map((product) => ({ ...product, condition: "" }));

export interface Standing extends Partial<BoardPallet> {
  readonly id: string;
  readonly on: string;
  readonly level?: number;
}
export const STANDING: readonly Standing[] = [
  { id: "1", on: "A1" },
  { id: "2", on: "A1", level: 1 },
  { id: "3", on: "A2" },
  { id: "4", on: "B1", productId: "tea" },
  { id: "5", on: "B1", level: 1, productId: "tea" },
];
export interface World {
  readonly places?: readonly BoardPlace[];
  readonly standing?: readonly Standing[];
  readonly waiting?: readonly BoardPallet[];
  readonly missing?: readonly BoardPallet[];
  readonly rules?: Partial<StockRules>;
  /** The stock is still being read. */
  readonly loading?: boolean;
  /** So is what has no spot. */
  readonly unplacedLoading?: boolean;
  /** Codes of spots due for a count: the others were counted yesterday. */
  readonly due?: readonly string[];
  /** Spots of the count "c1" that are not finished, by code. */
  readonly counting?: Readonly<
    Record<string, CountPage["lines"][number]["status"]>
  >;
}
const pallet = (id: string, over: Partial<BoardPallet> = {}): BoardPallet => ({
  id,
  code: `P-${id.padStart(6, "0")}`,
  productId: "film",
  lot: "",
  pieces: 40,
  w: 1_100,
  d: 1_000,
  h: 1_400,
  since: NOW - 5 * DAY,
  rev: 1,
  ...over,
});
export { pallet, place };

const boards = boardAssembler();
function boardOf(world: World): Board {
  const { standing = STANDING, places = PLACES, counting = {}, due } = world;
  const layout = {
    places,
    floors: [{ n: 1, x: 0, y: 0, z: 0, w: 20_000, d: 8_000, h: 5_000 }],
    areas: [],
    racks: [],
    signs: [],
  } as unknown as StockLayout;
  const part = {
    holds: standing.map(({ id, on, level = 0 }) => ({
      id: `hold-${id}`,
      palletId: id,
      zoneId: `zone-${on}`,
      stored: true,
      slot: { c: 0, l: level },
    })),
    pallets: standing.map(({ id, on: _on, level: _level, ...over }) => ({
      ...pallet(id, over),
      holdId: `hold-${id}`,
    })),
  } as unknown as StockPart;
  const marks = {
    settings: due
      ? places
          .filter(({ code }) => !due.includes(code))
          .map(({ id }) => ({ placeId: id, countedAt: NOW - DAY }))
      : [],
    counting: Object.entries(counting).map(([code, status]) => ({
      placeId: `id-${code}`,
      countId: "c1",
      status,
      still: true,
    })),
    problems: [],
  } as unknown as StockMarks;
  return {
    layout,
    stock: {
      ...boards(
        layout,
        partsOf(layout).map(() => part),
        marks,
      ),
      loading: world.loading ?? false,
    },
    marks,
    unplaced: {
      waiting: world.waiting ?? [],
      missing: world.missing ?? [],
      countedElsewhere: [],
      truncated: false,
    } as unknown as StockUnplaced,
    unplacedLoading: world.unplacedLoading ?? false,
    rules: withFlow({
      ...DEFAULT_STOCK_SETTINGS,
      sheets: true,
      waitPlaces: 9,
      blindCounts: false,
      fullPercent: 95,
      oldDays: 90,
      ...world.rules,
    }),
    products: new Map(PRODUCTS.map((product) => [product.id, product])),
    productsLoading: false,
  };
}

const NOK = { id: "u1", name: "Nok" };
type Line = CountPage["lines"][number];
export const line = (code: string, over: Partial<Line> = {}): Line =>
  ({
    locationId: `id-${code}`,
    place: code,
    status: "WAITING",
    done: false,
    missing: [],
    found: [],
    ...over,
  }) as Line;
/** A pallet as a line of a count names it. */
export const marked = (
  id: string,
  over: Partial<Omit<Line["missing"][number], "productId">> & {
    readonly productId?: string;
  } = {},
) =>
  ({
    id,
    code: `P-${id.padStart(6, "0")}`,
    productId: "film",
    product: "Stretch film",
    pieces: 40,
    ...over,
  }) as Line["missing"][number];
export const count = (over: Partial<CountPage> = {}): CountPage =>
  ({
    id: "c1",
    number: "C-000007",
    buildingId: "b1",
    status: "OPEN",
    scope: { kind: "AREA", name: "A" },
    blind: false,
    still: true,
    places: 2,
    counted: 0,
    startedAt: NOW - DAY,
    by: NOK,
    lines: [line("A1"), line("A2")],
    more: false,
    approval: { own: false, allowed: false },
    ...over,
  }) as CountPage;
/** What `countRefs.get` answers: with one of its spots, only that one. */
export const answerCount =
  (value: CountPage) =>
  ({ locationId }: Args) => ({
    ...value,
    lines:
      locationId === undefined
        ? value.lines
        : value.lines.filter((one) => one.locationId === locationId),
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
export const written = (over: object = {}) =>
  answer({ written: true, documentId: "c1", ...over });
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
  const requests: unknown[] = [];
  const heard = vi.fn((content: Args): unknown =>
    typeof reply === "function" ? reply(content) : reply,
  );
  registerTestMutation(reference, async (args: Args) => {
    const { requestId, ...content } = args;
    requests.push(requestId);
    return heard(content);
  });
  return Object.assign(heard, { requests });
}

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
  const { page, message, building } = current;
  return (
    <>
      <p data-testid="message">{message?.text}</p>
      <p data-testid="page">
        {[building.id, page.at, page.id, page.tab].filter(Boolean).join("/")}
      </p>
      {(DESK_PAGES.counting as readonly string[]).includes(page.at) ? (
        <CountingPages
          key={`${page.at}/${page.id ?? ""}`}
          page={{ ...page, at: page.at as CountingPage }}
        />
      ) : null}
    </>
  );
}

const BUILDINGS = [
  { id: "b1", code: "H1", name: "Hall 1" },
  { id: "b2", code: "H2", name: "Hall 2" },
] as unknown as readonly StockBuilding[];
function Building({ first }: { readonly first: World }) {
  const [board, setBoard] = useState(() => boardOf(first));
  const navigation = useDeskPage();
  useLayoutEffect(() => {
    change = (world) => setBoard(boardOf(world));
  }, []);
  return (
    <DeskProvider
      warehouseId="w1"
      building={
        BUILDINGS.find(({ id }) => id === navigation.buildingId) ??
        BUILDINGS[0]!
      }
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

/** Opens a page such as "count/c1/id-A1" or "labels//strips", as a link does. */
export function openPage(
  page: string,
  {
    world = {},
    chosen = [],
    picked = [],
    locale = "en",
    rights = LEAD,
  }: {
    readonly world?: World;
    /** Codes of spots that were chosen before. */
    readonly chosen?: readonly string[];
    readonly picked?: readonly string[];
    readonly locale?: AppLocale;
    readonly rights?: readonly string[];
  } = {},
) {
  const [at = "", id, tab] = page.split("/");
  window.history.pushState({}, "", `/${locale}/storage-map?at=todo`);
  const view = renderWithIntl(
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: rights }}>
      <NavigationGuardProvider>
        <Building first={world} />
      </NavigationGuardProvider>
    </EffectiveGrantsProvider>,
    { locale },
  );
  act(() => {
    desk.setPicked(new Set(picked));
    desk.setChosen(new Set(chosen.map((code) => `id-${code}`)));
  });
  act(() =>
    desk.open({
      at: at as CountingPage,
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
  /** Somebody changed the stock or the count. */
  change: (world: World) => act(() => change(world)),
};

/** Call it once in a test file. */
export function setUpCounting() {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    server.clear();
    // The print window waits for the fonts, which jsdom does not have.
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en");
    stop = trackAppHistory();
  });
  afterEach(() => {
    cleanup();
    stop?.();
  });
}
