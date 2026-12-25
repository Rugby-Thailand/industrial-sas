"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { useWords } from "../parts/useWords";
import { NothingHere } from "./NothingHere";
import { topFirst } from "./plan";

/** The ticked pallets, those on a spot from the top down, then the others. */
export function usePicked(
  board: Board,
  picked: ReadonlySet<string>,
): readonly BoardPallet[] {
  return useMemo(() => {
    const placed = topFirst(
      [...picked].flatMap((id) => board.stock.pallets.get(id) ?? []),
    );
    const waiting = board.unplaced.waiting.filter(
      (pallet) => picked.has(pallet.id) && !board.stock.pallets.has(pallet.id),
    );
    return [...placed.map(({ pallet }) => pallet), ...waiting];
  }, [board, picked]);
}

/** Which pallets a page is about, on one line. */
export function usePickedFacts() {
  const t = useTranslations("StockPlacing.picked");
  const words = useWords();
  const { board } = useDesk();
  return (pallets: readonly BoardPallet[]) => {
    const products = new Set(pallets.map((pallet) => pallet.productId));
    const [product] = products;
    const spots = new Set(
      pallets.flatMap(
        ({ id }) => board.stock.pallets.get(id)?.at.place.code ?? [],
      ),
    );
    return words.line(
      pallets.length === 1 && pallets[0]!.code,
      products.size === 1
        ? words.product(product!)
        : t("products", { count: products.size }),
      spots.size === 1
        ? [...spots][0]
        : spots.size > 1 && words.spots(spots.size),
    );
  };
}

/** After a reload nothing is ticked any more. */
export function NoneTicked({ title }: { readonly title: string }) {
  const t = useTranslations("StockPlacing.picked");
  return (
    <PanelPage title={title} parent={{ at: "stock" }}>
      <NothingHere title={t("none")} body={t("noneHint")} way="toStock" />
    </PanelPage>
  );
}
