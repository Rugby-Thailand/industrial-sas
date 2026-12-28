/**
 * A small building with the pages of the part "work" beside it, and a server
 * that answers what a test tells it. Import this file before anything else.
 */
import { act } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { useEffect, useState } from "react";
import { vi } from "vitest";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import type { StockBuilding } from "@/lib/convex/stockApi";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import type { BoardPlace } from "../../../../convex/model/stock/board";
import { DEFAULT_STOCK_SETTINGS } from "../../../../convex/model/stock/settings";
import { withFlow } from "./withFlow";
import { renderWithIntl } from "../../../../tests/fixtures/intl-render";
import { boardAssembler } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import { DeskProvider, useDesk, useMergedLayer } from "../desk/DeskContext";
import { DeskMessage } from "../desk/DeskMessage";
import { DeskSearchProvider } from "../desk/DeskSearch";
import type { MapLayer } from "../desk/mapLayers";
import { DESK_PAGES, type DeskPage, type WorkPage } from "../desk/pages";
import { useTabCounts } from "../desk/useTabCounts";
import type { DeskNavigation, OpenOptions } from "../desk/useDeskPage";
import { WorkPages } from "../work/WorkPages";

const server = vi.hoisted(() => ({
  answers: new Map<string, unknown>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  replies: new Map<string, unknown>(),
}));

vi.mock("@/lib/convex/react", () => {
  const nameOf = (reference: unknown) =>
    getFunctionName(reference as FunctionReference<"query">);
  const answerTo = (reference: unknown) => {
    const value = server.answers.get(nameOf(reference));
    return value === undefined
      ? undefined
      : { ok: true, requestId: "request", value };
  };
  return {
    useQuery: (reference: unknown, args: unknown) =>
      args === "skip" ? undefined : answerTo(reference),
    useQueries: (requests: Record<string, { query: unknown }>) =>
      Object.fromEntries(
        Object.entries(requests).map(([key, { query }]) => [
          key,
          answerTo(query),
        ]),
      ),
    useMutation: (reference: unknown) => (args: Record<string, unknown>) => {
      const name = nameOf(reference);
      const { requestId, ...content } = args;
      void requestId;
      server.calls.push({ name, args: content });
      return Promise.resolve({
        ok: true,
        requestId: "request",
        value: server.replies.get(name) ?? {
          written: true,
          documentId: "made",
          historyId: "history",
        },
      });
    },
    useConvex: () => ({
      query: (reference: unknown) => Promise.resolve(answerTo(reference)),
    }),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: "a",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ organization: { timezone: "Asia/Bangkok" } }),
}));

export const DAY = 86_400_000;
export const NOW = Date.parse("2026-12-25T05:00:00Z");
const TODAY = "2026-12-25";

const spot = (
  code: string,
  x: number,
  extra: Partial<BoardPlace> = {},
): BoardPlace => ({
  id: `id-${code}`,
  zoneId: `zone-${code}`,
  positionId: "",
  code,
  group: "A",
  floor: 1,
  x,
  y: 0,
  w: 2_500,
  d: 1_200,
  z: 0,
  h: 3_200,
  level: 0,
  bay: "",
  load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
  condition: "",
  ...extra,
});
const rack = (level: number) =>
  spot(`R1-${level}`, 9_000, {
    w: 1_300,
    h: 1_700,
    level,
    bay: "R1",
    rack: true,
    group: "R",
    floor: 2,
  });
const places = [
  spot("A1", 0),
  spot("A2", 3_000),
  spot("A3", 6_000, { condition: "DRY" }),
  rack(1),
  rack(2),
];

export const pallet = (id: string, extra: object = {}) => ({
  id,
  code: `P-${id}`,
  productId: "film",
  lot: "L1",
  pieces: 100,
  w: 1_100,
  d: 1_000,
  h: 1_400,
  since: NOW - 10 * DAY,
  rev: 1,
  holdId: `hold-${id}`,
  ...extra,
});
interface Standing {
  readonly id: string;
  readonly at: string;
  readonly c?: number;
  readonly l?: number;
  readonly stored?: boolean;
  readonly pallet?: object;
}

/** Two on each other in A1, one beside them. A2 and the rack are empty. */
const STOCK: readonly Standing[] = [
  { id: "low", at: "A1" },
  { id: "top", at: "A1", l: 1 },
  { id: "side", at: "A1", c: 1, pallet: { productId: "glue", lot: "L2" } },
];

export interface World {
  readonly stock?: readonly Standing[];
  readonly marks?: object;
  readonly settings?: readonly object[];
  readonly waiting?: readonly object[];
  readonly missing?: readonly object[];
  readonly rules?: object;
  /** The places are there, what stands on them is still on its way. */
  readonly loading?: boolean;
}
function boardOf({
  stock = STOCK,
  marks = {},
  settings = [],
  waiting = [],
  missing = [],
  rules = {},
  loading = false,
}: World = {}): Board {
  const layout = {
    places,
    floors: [{ n: 1 }, { n: 2 }],
    areas: [],
    racks: [],
    signs: [],
  };
  const allMarks = { settings, counting: [], problems: [], ...marks };
  const part = {
    pallets: stock.map((one) => pallet(one.id, one.pallet)),
    holds: stock.map(({ id, at, c = 0, l = 0, stored = true }) => ({
      id: `hold-${id}`,
      palletId: id,
      zoneId: `zone-${at}`,
      stored,
      slot: { c, l },
    })),
  };
  return {
    layout,
    stock: boardAssembler()(
      layout as never,
      [loading ? undefined : (part as never)],
      allMarks as never,
    ),
    marks: allMarks,
    unplaced: { waiting, missing, countedElsewhere: [], truncated: false },
    unplacedLoading: loading,
    rules: withFlow({
      ...DEFAULT_STOCK_SETTINGS,
      fullPercent: 95,
      oldDays: 90,
      ...rules,
    }),
    products: new Map(
      [
        ["film", "Film", ""],
        ["glue", "Glue", "DRY"],
      ].map(([id, name, condition]) => [
        id,
        { id, name, condition, sku: `SKU-${id}`, unit: "pcs" },
      ]),
    ),
    productsLoading: false,
  } as unknown as Board;
}

const ALL_RIGHTS: readonly string[] = Object.values(CODE.stock);
const nothing = { items: [], more: false };
/** Every list is there and empty. */
export function resetServer() {
  window.localStorage.clear();
  server.calls.length = 0;
  server.replies.clear();
  server.answers.clear();
  for (const name of [
    "stock/shipments:list",
    "stock/deliveries:list",
    "stock/deliveries:keptApart",
    "stock/transfers:coming",
    "stock/moves:list",
    "stock/counts:open",
    "stock/problems:list",
    "stock/products:minimums",
    "stock/returns:returnable",
    "stock/papers:find",
    "stock/history:about",
  ])
    server.answers.set(name, nothing);
}
export const answer = (name: string, value: unknown) =>
  server.answers.set(name, value);
export const refuse = (name: string, code: string, values: object = {}) =>
  server.replies.set(name, { written: false, error: { code, values } });
export const { calls } = server;

export interface Seen {
  /** Every page that was asked for. */
  readonly opened: DeskPage[];
  readonly options: (OpenOptions | undefined)[];
  desk: ReturnType<typeof useDesk>;
  layer: MapLayer;
  /** Somebody else changed something: the board comes in again. */
  change: (world: World) => void;
}

type Look = (desk: Seen["desk"], layer: MapLayer) => void;

function Panel({ look }: { readonly look: Look }) {
  const desk = useDesk();
  const layer = useMergedLayer();
  useEffect(() => {
    look(desk, layer);
  });
  const { page } = desk;
  const { todo } = useTabCounts();
  return (
    <>
      <p data-testid="open-work">{todo}</p>
      {(DESK_PAGES.work as readonly string[]).includes(page.at) ? (
        <WorkPages
          key={`${page.at}/${page.id}`}
          page={page as DeskPage & { at: WorkPage }}
        />
      ) : (
        <p>another part</p>
      )}
      <DeskMessage />
    </>
  );
}

function Screen({
  start,
  board: first,
  seen,
  look,
  ready,
  rights,
}: {
  readonly start: DeskPage;
  readonly board: Board;
  readonly seen: Seen;
  readonly look: Look;
  readonly ready: (setBoard: (board: Board) => void) => void;
  readonly rights: readonly string[];
}) {
  const [pages, setPages] = useState<readonly DeskPage[]>([start]);
  const [board, setBoard] = useState(first);
  useEffect(() => ready(setBoard), [ready]);
  const navigation: DeskNavigation = {
    page: pages.at(-1)!,
    buildingId: "house",
    open(page, options) {
      seen.opened.push(page);
      seen.options.push(options);
      options?.first?.();
      setPages((all) => [...(options?.replace ? all.slice(0, -1) : all), page]);
    },
    back: (parent = { at: "todo" }) =>
      setPages((all) => (all.length > 1 ? all.slice(0, -1) : [parent])),
  };
  const building = { id: "house", code: "H1", name: "House" } as never;
  return (
    <EffectiveGrantsProvider value={{ ready: true, grantedCodes: rights }}>
      <DeskProvider
        warehouseId="warehouse"
        building={building}
        buildings={[
          building,
          { id: "other", code: "H2", name: "Other house" } as StockBuilding,
        ]}
        board={board}
        navigation={navigation}
        today={TODAY}
        now={NOW}
      >
        <DeskSearchProvider>
          <Panel look={look} />
        </DeskSearchProvider>
      </DeskProvider>
    </EffectiveGrantsProvider>
  );
}

export function openPage(
  start: DeskPage,
  {
    locale = "en",
    rights = ALL_RIGHTS,
    ...world
  }: World & {
    readonly locale?: "en" | "th";
    readonly rights?: readonly string[];
  } = {},
): Seen {
  const seen = { opened: [], options: [] } as unknown as Seen;
  const look: Look = (desk, layer) => Object.assign(seen, { desk, layer });
  const ready = (setBoard: (board: Board) => void) => {
    seen.change = (world) => act(() => setBoard(boardOf(world)));
  };
  renderWithIntl(
    <Screen
      start={start}
      board={boardOf(world)}
      seen={seen}
      look={look}
      ready={ready}
      rights={rights}
    />,
    { locale },
  );
  return seen;
}
