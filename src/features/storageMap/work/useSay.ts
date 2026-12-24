"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useWords } from "../parts/useWords";
import { groupBy } from "../parts/groupBy";

/** Lists in a sentence: some names, and how many more there are. */
export function useSay() {
  const t = useTranslations("StockWork.say");
  const format = useFormatter();
  const words = useWords();
  return useMemo(() => {
    const names = (all: readonly string[], most: number, spots = false) => {
      const left = all.length - most;
      // "and 1 more" says less than the name itself.
      if (left <= 1) return format.list(all);
      const list = all.slice(0, most).join(", ");
      return spots
        ? t("moreSpots", { list, count: left })
        : t("more", { list, count: left });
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
  }, [t, format, words]);
}
