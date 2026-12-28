"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@/lib/convex/react";
import type {
  stockBoardRefs,
  StockLayout,
  StockMarks,
  StockPart,
  StockUnplaced,
} from "@/lib/convex/stockApi";
import { useProducts, useSameItems, valueOf } from "@/features/storageKit";
import type { BoardProduct } from "../../../../convex/model/stock/board";
import { flowRules } from "../../../../convex/model/stock/flow";
import {
  DEFAULT_STOCK_SETTINGS,
  type StockRules,
} from "../../../../convex/model/stock/settings";
import { boardAssembler, partsOf, type BoardStock } from "./boardStock";
import { boardQueries, stockQueries } from "./waitingQueries";

const NO_UNPLACED: StockUnplaced = {
  waiting: [],
  countedElsewhere: [],
  missing: [],
  truncated: false,
};
const NO_MARKS: StockMarks = { settings: [], counting: [], problems: [] };
const FALLBACK_RULES: StockRules = {
  ...DEFAULT_STOCK_SETTINGS,
  flow: flowRules(null),
  signs: {},
  // Until the warehouse's rules are here, no pallet is called unfinished.
  nextSigns: [],
  floorLanguages: [],
  sheets: true,
  waitPlaces: 9,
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

function useStockParts(warehouseId: string, layout: StockLayout | undefined) {
  const requests = useMemo(
    () => stockQueries(warehouseId, layout ? partsOf(layout) : []),
    [warehouseId, layout],
  );
  const answers: Answers<typeof stockBoardRefs.stock> = useQueries(requests);
  return useSameItems(
    Object.keys(requests).map(
      (key): StockPart | undefined => valueOf(answers[key]) ?? undefined,
    ),
  );
}
