"use client";

import { ListChecks, Lock, MapPinOff, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { preferences } from "@/lib/browser/storage";
import { conditionAt } from "../../../../convex/model/stock/board";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { useLow } from "../data/useLow";
import { useDesk } from "../desk/DeskContext";
import { useDeskSearch } from "../desk/DeskSearch";
import { PanelPage } from "../desk/PanelPage";
import { useLegendFilter } from "../desk/useLegendFilter";
import { Late } from "../parts/Late";
import { Figure } from "../parts/Meter";
import { useWords } from "../parts/useWords";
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
import { useSay } from "./useSay";
import { useDayOf } from "../parts/useDayOf";
import { namesIn, SpotTiles } from "./SpotTiles";
import { Sign, StockList, StockRows } from "./StockList";

/** Days that fill the bar of a lot. */
const LONG = 90;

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
    <PanelPage title={t(`views.${view}`)}>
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
  const most = rows.reduce((top, row) => Math.max(top, row.pallets), 1);
  const oldest = rows.reduce((top, row) => Math.max(top, row.oldest), 1);
  const answer = useLow();
  const low = new Set<string>(
    answer?.ok
      ? answer.value?.items.map(({ product }) => product.productId)
      : [],
  );
  return (
    <StockList
      view="products"
      rows={rows}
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
      <StockRows
        title={t("views.products")}
        rows={rows}
        keyOf={(row: ProductRow) => row.productId}
      >
        {(row) => (
          <ListRow
            arrow={false}
            title={
              <>
                {words.product(row.productId)}
                {low.has(row.productId) ? (
                  <Sign icon={TriangleAlert} said={t("belowLeast")} />
                ) : null}
                {row.waiting > 0 ? (
                  <Sign
                    icon={MapPinOff}
                    said={t("waiting", { count: row.waiting })}
                  />
                ) : null}
              </>
            }
            value={
              sort === "oldest" ? (
                <Figure
                  share={row.oldest / oldest}
                  said={t("oldest", { days: row.oldest })}
                >
                  {words.daysShort(row.oldest)}
                </Figure>
              ) : (
                <Figure
                  share={row.pallets / most}
                  said={words.line(
                    words.pallets(row.pallets),
                    words.pieces(row.pieces, row.productId),
                  )}
                >
                  {words.number(row.pallets)}
                </Figure>
              )
            }
            onOpen={() => open({ at: "product", id: row.productId })}
          />
        )}
      </StockRows>
    </StockList>
  );
}

function Lots({ clear, ...shown }: ListProps) {
  const t = useTranslations("StockWork.stock");
  const { board, now } = useDesk();
  const words = useWords();
  const say = useSay();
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
  const oldest = rows.reduce((top, row) => Math.max(top, row.oldest), 1);
  const soon = board.rules.expirySoonDays;
  /** The time it still has, or its age where that is the order. */
  const timeOf = (row: LotRow) => {
    if (sort === "oldest")
      return (
        <Figure
          share={row.oldest / oldest}
          said={t("oldest", { days: row.oldest })}
        >
          {words.daysShort(row.oldest)}
        </Figure>
      );
    if (row.expires === undefined)
      return row.undated ? <Late>{t("noDate")}</Late> : null;
    const left = words.daysTo(row.expires);
    if (left < 0)
      return (
        <Figure share={1} tone="danger">
          {t("expired")}
        </Figure>
      );
    return (
      <Figure
        // Full is a season; the end of the bar is the day itself.
        share={left / LONG}
        tone={left <= soon ? "warning" : "calm"}
        said={t("bestBefore", { day: words.day(row.expires) })}
      >
        {words.daysShort(left)}
      </Figure>
    );
  };
  return (
    <StockList
      view="lots"
      rows={rows}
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
      <StockRows
        title={t("views.lots")}
        rows={rows}
        keyOf={(row: LotRow) => `${row.productId}|${row.lot}`}
      >
        {(row) => (
          <ListRow
            arrow={false}
            title={
              <>
                {row.lot || t("noLot")}
                {row.held ? <Sign icon={Lock} said={t("onHold")} /> : null}{" "}
                <span className="text-xs font-normal text-muted">
                  {say.times(row.pallets, words.product(row.productId))}
                </span>
              </>
            }
            value={timeOf(row)}
            onOpen={() => void go.lot(row.productId, row.lot, row.ids)}
          />
        )}
      </StockRows>
    </StockList>
  );
}

function Spots({ states, clear }: ListProps) {
  const t = useTranslations("StockWork.stock");
  const { now } = useDesk();
  const words = useWords();
  const go = useGo();
  const [sort, setSort] = useSort("spots");
  const rows = useMemo(() => spotRows(states, now, sort), [states, now, sort]);
  return (
    <StockList
      view="spots"
      rows={rows}
      sort={sort}
      onSort={setSort}
      clear={clear}
      actions={
        <IconButton
          variant="ghost"
          label={t("selectAll", { count: rows.length })}
          onClick={() =>
            go.withSpots(
              { at: "spots" },
              rows.map(({ state }) => state.place.id),
            )
          }
        >
          <ListChecks aria-hidden="true" />
        </IconButton>
      }
      csv={(row) => {
        const { place, settings, seats } = row.state;
        const condition = conditionAt(row.state);
        return [
          place.code,
          row.used,
          freeOf(row),
          namesIn(row, words).join(", "),
          roundPieces(
            seats.reduce(
              (sum, { state, pallet }) =>
                sum + (state === "target" ? 0 : pallet.pieces),
              0,
            ),
          ),
          row.oldest < 0 ? "" : row.oldest,
          condition ? words.condition(condition) : "",
          settings.closed ?? "",
        ];
      }}
    >
      <SpotTiles rows={rows} />
    </StockList>
  );
}
