"use client";

import { useMemo } from "react";
import { useQuery } from "@/lib/convex/react";
import {
  stockProductRefs,
  type StockMinimums,
  type StockUnplaced,
} from "@/lib/convex/stockApi";
import { lowOf } from "../../../../convex/model/stock/ordering";
import { piecesHere } from "../../../../convex/model/stock/reporting";
import { useDesk } from "../desk/DeskContext";
import type { BoardStock } from "./boardStock";

/** What runs low, from what is here now and the minimums somebody set. */
export function lowStock(
  { items, more }: StockMinimums,
  stock: Pick<BoardStock, "pallets" | "loose">,
  { waiting, countedElsewhere, truncated }: StockUnplaced,
) {
  const elsewhere = new Set<string>(countedElsewhere);
  const here = piecesHere([
    ...[...stock.pallets.values(), ...stock.loose].map(({ pallet }) => pallet),
    ...waiting.filter(({ id }) => !elsewhere.has(id)),
  ]);
  return { items: lowOf(items, here), more: more || truncated };
}
export type LowProduct = ReturnType<typeof lowStock>["items"][number];

/**
 * Products with less here than their minimum, the shortest first, as an answer
 * of the server looks. Nothing until everything here is known: half of the
 * stock would run low.
 */
export function useLow() {
  const { warehouseId, building, board } = useDesk();
  const at = { warehouseId, buildingId: building.id };
  const answer = useQuery(stockProductRefs.minimums, at);
  const { stock, unplaced } = board;
  const loading = stock.loading || board.unplacedLoading;
  return useMemo(() => {
    if (!answer?.ok) return answer;
    if (!answer.value) return { ...answer, value: null };
    return loading
      ? undefined
      : { ...answer, value: lowStock(answer.value, stock, unplaced) };
  }, [answer, loading, stock, unplaced]);
}
