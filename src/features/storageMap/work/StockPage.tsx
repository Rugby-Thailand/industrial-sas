"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { preferences } from "@/lib/browser/storage";
import { downloadCsv, toCsv } from "@/lib/csv";
import { conditionAt } from "../../../../convex/model/stock/board";
import { useLow } from "../data/useLow";
import { useDesk } from "../desk/DeskContext";
import { useDeskSearch } from "../desk/DeskSearch";
import { PanelPage } from "../desk/PanelPage";
import { useLegendFilter } from "../desk/useLegendFilter";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { SpaceMeter } from "../parts/Meter";
import {
  freeOf,
  lotRows,
  productRows,
  SORTS,
  spotRows,
  STOCK_VIEWS,
  type LotRow,
  type ProductRow,
  type SortOf,
  type SpotFacts,
  type StockPallet,
  type StockView,
} from "./stockRows";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useSay } from "./useSay";
import { useDayOf } from "../parts/useDayOf";
import { StockLoading } from "./StockLoading";

const FIRST_ROWS = 100;

/** The way a person sorted a list stays theirs. */
function useSort<View extends StockView>(view: View) {
  const key = `storage-map:sort:${view}`;
  const known: readonly string[] = SORTS[view];
  const [sort, setSort] = useState(() =>
    preferences.read(
      key,
      (value) => (known.includes(String(value)) ? String(value) : known[0]!),
      known[0]!,
    ),
  );
  return [
    sort as SortOf<View>,
    (next: string) => {
      setSort(next);
      preferences.write(key, next);
    },
  ] as const;
}

export function StockPage({ tab }: { readonly tab?: string | undefined }) {
  const t = useTranslations("StockWork.stock");
  const { board, floor, setFloor, setQuery, setLegend, open } = useDesk();
  const { hits } = useDeskSearch();
  const lit = useLegendFilter();
  const go = useGo();
  const rights = useRights();
  const view = STOCK_VIEWS.find((one) => one === tab) ?? "products";
  const { unplaced } = board;
  const { places, pallets } = board.stock;
  const codes = hits?.codes;
  const states = useMemo(
    () =>
      places.filter(
        ({ place }) =>
          (floor === null || String(place.floor) === floor) &&
          (!codes || codes.has(place.code)) &&
          (!lit || lit.codes.has(place.code)),
      ),
    [places, floor, codes, lit],
  );
  // On no spot, so on no floor and of no colour: a search may still mean them.
  const waiting = useMemo((): readonly StockPallet[] => {
    if (floor !== null || lit) return [];
    return (hits ? hits.waiting : unplaced.waiting).flatMap((pallet) =>
      pallets.has(pallet.id) ? [] : { pallet },
    );
  }, [unplaced.waiting, pallets, floor, lit, hits]);
  const clear =
    floor !== null || codes || lit ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setFloor(null);
          setQuery("");
          setLegend(null);
        }}
      >
        {t("clearFilter")}
      </Button>
    ) : null;
  const List = LISTS[view];
  return (
    <PanelPage
      title={t(`views.${view}`)}
      foot={
        <>
          {rights.goods ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "addPallets" })}
            >
              {t("addPallets")}
            </Button>
          ) : null}
          {rights.plan ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => go.withPallets({ at: "ship" }, [])}
            >
              {t("shipOut")}
            </Button>
          ) : null}
        </>
      }
    >
      <Segmented
        fill
        label={t("show")}
        value={view}
        options={STOCK_VIEWS.map((value) => ({
          value,
          label: t(`views.${value}`),
        }))}
        onValueChange={(next) =>
          open({ at: "stock", tab: next }, { replace: true })
        }
      />
      <List
        key={view}
        states={states}
        waiting={waiting}
        only={lit?.pallets}
        clear={clear}
      />
    </PanelPage>
  );
}

interface ListProps {
  readonly states: SpotFacts["state"][];
  /** Pallets here that have no spot yet. */
  readonly waiting: readonly StockPallet[];
  /** Of the legend entry that is pressed, such as "On hold". */
  readonly only: ReadonlySet<string> | undefined;
  /** Shown while a floor, a search or the legend narrows the list. */
  readonly clear: ReactNode;
}
const LISTS = {
  products: Products,
  lots: Lots,
  spots: Spots,
} as const satisfies Record<StockView, (props: ListProps) => ReactNode>;

/** Pallets that stand on these spots, have one of them kept, or wait. */
function usePallets({ states, waiting, only }: Omit<ListProps, "clear">) {
  const { board } = useDesk();
  const { pallets } = board.stock;
  return useMemo(
    (): readonly StockPallet[] => [
      ...states.flatMap(({ seats }) =>
        seats.flatMap(({ state, pallet }) =>
          state === "target" || only?.has(pallet.id) === false
            ? []
            : (pallets.get(pallet.id) ?? []),
        ),
      ),
      ...waiting,
    ],
    [states, waiting, pallets, only],
  );
}

function Products({ clear, ...shown }: ListProps) {
  const t = useTranslations("StockWork.stock");
  const { board, now, open } = useDesk();
  const words = useWords();
  const [sort, setSort] = useSort("products");
  const pallets = usePallets(shown);
  const rows = useMemo(
    () => productRows(pallets, board.products, now, sort),
    [pallets, board.products, now, sort],
  );
  const answer = useLow();
  const low = new Set<string>(
    answer?.ok
      ? answer.value?.items.map(({ product }) => product.productId)
      : [],
  );
  return (
    <Rows
      view="products"
      rows={rows}
      keyOf={(row: ProductRow) => row.productId}
      sort={sort}
      onSort={setSort}
      clear={clear}
      csv={(row) => [
        words.product(row.productId),
        row.pallets,
        row.pieces,
        row.spots,
        row.waiting,
        row.oldest,
      ]}
    >
      {({ productId, pallets, pieces, spots, waiting, oldest }) => (
        <ListRow
          title={words.product(productId)}
          facts={words.line(
            words.pieces(pieces, productId),
            spots > 0 && words.spots(spots),
            waiting > 0 && t("waiting", { count: waiting }),
            t("oldest", { days: oldest }),
          )}
          value={words.pallets(pallets)}
          status={
            low.has(productId) ? (
              <StatusBadge compact tone="warning" label={t("belowLeast")} />
            ) : null
          }
          onOpen={() => open({ at: "product", id: productId })}
        />
      )}
    </Rows>
  );
}

function Lots({ clear, ...shown }: ListProps) {
  const t = useTranslations("StockWork.stock");
  const { board, now } = useDesk();
  const words = useWords();
  const go = useGo();
  const dayOf = useDayOf();
  const [sort, setSort] = useSort("lots");
  const pallets = usePallets(shown);
  const rows = useMemo(
    () =>
      lotRows(
        pallets.map(({ pallet }) => pallet),
        board.products,
        { now, dayOf },
        sort,
      ),
    [pallets, board.products, now, dayOf, sort],
  );
  const statusOf = ({ expires, held, undated }: LotRow) => {
    const left = expires === undefined ? null : words.daysTo(expires);
    if (left !== null && left < 0)
      return <StatusBadge compact tone="danger" label={t("expired")} />;
    if (held) return <StatusBadge compact tone="warning" label={t("onHold")} />;
    if (undated)
      return <StatusBadge compact tone="warning" label={t("noDate")} />;
    return left !== null && left <= board.rules.expirySoonDays ? (
      <StatusBadge
        compact
        tone="warning"
        label={t("expiresIn", { days: left })}
      />
    ) : null;
  };
  return (
    <Rows
      view="lots"
      rows={rows}
      keyOf={(row: LotRow) => `${row.productId}|${row.lot}`}
      sort={sort}
      onSort={setSort}
      clear={clear}
      csv={(row) => [
        row.lot,
        words.product(row.productId),
        row.pallets,
        row.pieces,
        row.expires ?? "",
        row.oldest,
      ]}
    >
      {(row) => (
        <ListRow
          title={row.lot || t("noLot")}
          facts={words.line(
            words.product(row.productId),
            row.expires === undefined
              ? t("oldest", { days: row.oldest })
              : t("bestBefore", { day: words.day(row.expires) }),
          )}
          value={words.pallets(row.pallets)}
          status={statusOf(row)}
          onOpen={() => void go.lot(row.productId, row.lot, row.ids)}
        />
      )}
    </Rows>
  );
}

function Spots({ states, clear }: ListProps) {
  const t = useTranslations("StockWork.stock");
  const { now } = useDesk();
  const words = useWords();
  const say = useSay();
  const go = useGo();
  const [sort, setSort] = useSort("spots");
  const rows = useMemo(() => spotRows(states, now, sort), [states, now, sort]);
  const namesIn = ({ state }: SpotFacts) =>
    [...new Set(state.seats.map(({ pallet }) => pallet.productId))].map(
      words.product,
    );
  return (
    <Rows
      view="spots"
      rows={rows}
      keyOf={({ state }: SpotFacts) => state.place.id}
      sort={sort}
      onSort={setSort}
      clear={clear}
      actions={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            go.withSpots(
              { at: "spots" },
              rows.map(({ state }) => state.place.id),
            )
          }
        >
          {t("selectAll", { count: rows.length })}
        </Button>
      }
      csv={(row) => {
        const { place, settings, seats } = row.state;
        const condition = conditionAt(row.state);
        return [
          place.code,
          row.used,
          freeOf(row),
          namesIn(row).join(", "),
          seats.reduce((sum, { pallet }) => sum + pallet.pieces, 0),
          row.oldest < 0 ? "" : row.oldest,
          condition ? words.condition(condition) : "",
          settings.closed ?? "",
        ];
      }}
    >
      {(row) => {
        const { place, settings } = row.state;
        const names = namesIn(row);
        return (
          <ListRow
            title={place.code}
            facts={
              settings.closed === undefined
                ? names.length
                  ? say.names(names)
                  : t("empty")
                : t("closed", { reason: settings.closed })
            }
            value={t("usedOf", { used: row.used, room: row.room })}
            status={
              <SpaceMeter used={row.used} room={row.room} className="w-16" />
            }
            onOpen={() => go.spot(place.id)}
          />
        );
      }}
    </Rows>
  );
}

/** One of the lists, with its order and its file for Excel. */
function Rows<Row>({
  view,
  rows,
  keyOf,
  sort,
  onSort,
  clear,
  actions,
  csv,
  children,
}: {
  readonly view: StockView;
  readonly rows: readonly Row[];
  readonly keyOf: (row: Row) => string;
  readonly sort: string;
  readonly onSort: (sort: string) => void;
  readonly clear: ReactNode;
  readonly actions?: ReactNode;
  readonly csv: (row: Row) => readonly (string | number)[];
  readonly children: (row: Row) => ReactNode;
}) {
  const t = useTranslations("StockWork.stock");
  const { building, today, tell, board } = useDesk();
  const words = useWords();
  const save = () => {
    const file = `${t(`views.${view}`)} ${building.code} ${today}.csv`;
    downloadCsv(
      file,
      toCsv(
        HEADS[view].map((head) => t(`heads.${head}`)),
        rows.map(csv),
      ),
    );
    tell({ text: t("saved", { file }) });
  };
  if (board.stock.loading || board.unplacedLoading) return <StockLoading />;
  if (rows.length === 0)
    return (
      <EmptyState title={clear ? t("nothing") : t("none")} action={clear} />
    );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SelectControl
          size="compact"
          label={t("sort")}
          placeholder={t("sort")}
          emptyLabel={t("sort")}
          value={sort}
          options={SORTS[view].map((value) => ({
            value,
            label: t(`sorts.${value}`),
          }))}
          onValueChange={onSort}
          className="relative min-h-9 w-auto min-w-40 py-1 after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']"
        />
        <div className="flex flex-wrap items-center gap-1">
          {clear}
          {actions}
        </div>
      </div>
      <Group
        title={t(`views.${view}`)}
        meta={words.number(rows.length)}
        items={rows}
        keyOf={keyOf}
        first={FIRST_ROWS}
        actions={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // A file with half of the names in it is of no use to anybody.
            disabled={board.productsLoading}
            onClick={save}
          >
            {t("export")}
          </Button>
        }
      >
        {children}
      </Group>
    </>
  );
}
const HEADS = {
  products: ["product", "pallets", "pieces", "spots", "waiting", "oldest"],
  lots: ["lot", "product", "pallets", "pieces", "bestBefore", "oldest"],
  spots: [
    "spot",
    "pallets",
    "room",
    "products",
    "pieces",
    "oldest",
    "condition",
    "closed",
  ],
} as const satisfies Record<StockView, readonly string[]>;
