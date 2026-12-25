"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@/lib/convex/react";
import {
  stockBoardRefs,
  type StockLayout,
  type StockMarks,
  type StockPart,
  type StockUnplaced,
} from "@/lib/convex/stockApi";
import type { BoardProduct } from "../../../../convex/model/stock/board";
import {
  DEFAULT_STOCK_SETTINGS,
  type StockRules,
} from "../../../../convex/model/stock/settings";
import { boardAssembler, partsOf, type BoardStock } from "./boardStock";
import { boardQueries } from "./waitingQueries";

const NO_UNPLACED: StockUnplaced = {
  waiting: [],
  countedElsewhere: [],
  missing: [],
  truncated: false,
};
const NO_MARKS: StockMarks = { settings: [], counting: [], problems: [] };
const FALLBACK_RULES: StockRules = {
  ...DEFAULT_STOCK_SETTINGS,
  fullPercent: 95,
  oldDays: 90,
};

/** Everything the map and its pages know about the open building. */
export interface Board {
  readonly layout: StockLayout;
  readonly stock: BoardStock;
  readonly marks: StockMarks;
  readonly unplaced: StockUnplaced;
  /** What waits for a spot is still coming in: do not call it nothing. */
  readonly unplacedLoading?: boolean;
  readonly rules: StockRules;
  readonly products: ReadonlyMap<string, BoardProduct>;
  /** The product list is still coming in. */
  readonly productsLoading: boolean;
}

export type BoardState =
  | { readonly kind: "loading" }
  /** Archived, of another warehouse, or never there. */
  | { readonly kind: "missing" }
  | { readonly kind: "denied"; readonly requestId: string }
  | { readonly kind: "ready"; readonly board: Board };

type Answers<Reference extends { _returnType: unknown }> = Record<
  string,
  Reference["_returnType"] | Error | undefined
>;

/** An answer that is here and allowed; a failed part throws to the page. */
function valueOf<T>(
  answer:
    { readonly ok: boolean; readonly value?: T } | Error | undefined | null,
): T | undefined {
  if (answer instanceof Error) throw answer;
  return answer?.ok ? answer.value : undefined;
}

export function useBoard(warehouseId: string, buildingId: string): BoardState {
  const ask = boardQueries({ warehouseId, buildingId });
  const layoutAnswer = useQuery(ask.layout.query, ask.layout.args);
  const marks = valueOf(useQuery(ask.marks.query, ask.marks.args));
  const unplaced = valueOf(useQuery(ask.unplaced.query, ask.unplaced.args));
  const rules = valueOf(useQuery(ask.rules.query, ask.rules.args));
  const { products, loading: productsLoading } = useProducts(warehouseId);
  const layout = valueOf(layoutAnswer);
  const parts = useStockParts(warehouseId, layout ?? undefined);
  const [assemble] = useState(boardAssembler);

  const stock = useMemo(
    () => layout && assemble(layout, parts, marks ?? undefined),
    [assemble, layout, parts, marks],
  );
  const board = useMemo(
    () =>
      layout && stock
        ? {
            layout,
            stock,
            marks: marks ?? NO_MARKS,
            unplaced: unplaced ?? NO_UNPLACED,
            unplacedLoading: unplaced === undefined,
            rules: rules ?? FALLBACK_RULES,
            products,
            productsLoading,
          }
        : undefined,
    [layout, stock, marks, unplaced, rules, products, productsLoading],
  );

  if (layoutAnswer === undefined) return { kind: "loading" };
  if (!layoutAnswer.ok)
    return { kind: "denied", requestId: layoutAnswer.requestId };
  return board ? { kind: "ready", board } : { kind: "missing" };
}

/** One live query per part, so a moved pallet sends one part again. */
function useStockParts(warehouseId: string, layout: StockLayout | undefined) {
  const requests = useMemo(
    () =>
      Object.fromEntries(
        (layout ? partsOf(layout) : []).map((zoneIds, i) => [
          String(i),
          { query: stockBoardRefs.stock, args: { warehouseId, zoneIds } },
        ]),
      ),
    [warehouseId, layout],
  );
  const answers: Answers<typeof stockBoardRefs.stock> = useQueries(requests);
  return useSameItems(
    Object.keys(requests).map(
      (key): StockPart | undefined => valueOf(answers[key]) ?? undefined,
    ),
  );
}

/** The warehouse's products, one large part after another. */
function useProducts(warehouseId: string) {
  const [open, setOpen] = useState<{
    readonly warehouseId: string;
    /** Where the parts after the first one start. */
    readonly starts: readonly number[];
  }>({ warehouseId, starts: [] });
  const starts = open.warehouseId === warehouseId ? open.starts : NONE;
  const requests = useMemo(
    () =>
      Object.fromEntries(
        [undefined, ...starts].map((from, i) => [
          String(i),
          {
            query: stockBoardRefs.products,
            args: { warehouseId, ...(from === undefined ? {} : { from }) },
          },
        ]),
      ),
    [warehouseId, starts],
  );
  const answers: Answers<typeof stockBoardRefs.products> = useQueries(requests);
  const pages = useSameItems(
    Object.keys(requests).map((key) => valueOf(answers[key])),
  );
  const next = pages.at(-1)?.next ?? null;
  // The next part is asked for as soon as this one says where it starts.
  if (next !== null && !starts.includes(next))
    setOpen({ warehouseId, starts: [...starts, next] });
  const products = useMemo(
    () =>
      new Map<string, BoardProduct>(
        pages
          .flatMap((page) => page?.products ?? [])
          .map((product) => [product.id, product]),
      ),
    [pages],
  );
  return {
    products,
    loading: next !== null || pages.some((page) => page === undefined),
  };
}
const NONE: readonly number[] = [];

/** The same array as before while its items are the same. */
function useSameItems<T>(items: readonly T[]): readonly T[] {
  const [kept, setKept] = useState(items);
  if (
    kept !== items &&
    (kept.length !== items.length || items.some((item, i) => item !== kept[i]))
  ) {
    setKept(items);
    return items;
  }
  return kept;
}
