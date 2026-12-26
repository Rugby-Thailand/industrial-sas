"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useList } from "@/features/storageKit";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useWords } from "../parts/useWords";
import { groupBy } from "../parts/groupBy";

/** Lists in a sentence: some names, and how many more there are. */
export function useSay() {
  const t = useTranslations("StockWork.say");
  const list = useList();
  const words = useWords();
  return useMemo(() => {
    const names = (all: readonly string[], most: number, spots = false) => {
      const left = all.length - most;
      // "and 1 more" says less than the name itself.
      if (left <= 1) return list(all);
      const first = { list: all.slice(0, most).join(", "), count: left };
      return spots ? t("moreSpots", first) : t("more", first);
    };
    const times = (count: number, product: string) =>
      t("times", { count, product });
    return {
      /** "3 × Cola". */
      times,
      names: (all: readonly string[], most = 2) => names(all, most),
      spots: (codes: readonly string[], most = 3) => names(codes, most, true),
      /** "3 × Water 600 ml, 2 × Cola". */
      goods: (pallets: readonly Pick<BoardPallet, "productId">[]) =>
        names(
          [...groupBy(pallets, ({ productId }) => productId)].map(
            ([productId, group]) =>
              times(group.length, words.product(productId)),
          ),
          2,
        ),
    };
  }, [t, list, words]);
}
