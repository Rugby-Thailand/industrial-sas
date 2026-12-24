"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import type { ShipmentPage } from "@/lib/convex/stockApi";
import { useWords } from "../parts/useWords";

type AskedFor = Pick<
  ShipmentPage["lines"][number],
  "unit" | "quantity" | "product"
>;

/** What the pages about shipments say in the same words. */
export function useTradeWords() {
  const t = useTranslations("StockTrade.words");
  const words = useWords();
  const format = useFormatter();
  return useMemo(() => {
    const amountOf = (amount: string, product: string) =>
      t("amountOf", { amount, product });
    const list = (texts: readonly string[]) => format.list([...texts]);
    return {
      list,
      /** "40 pieces of Film A". */
      piecesOf: (
        pieces: number,
        product: { readonly productId: string; readonly name: string },
      ) => amountOf(words.pieces(pieces, product.productId), product.name),
      /** What a shipment asks for or misses: "2 pallets of Film A". */
      lines: (lines: readonly AskedFor[]) =>
        list(
          lines.map(({ unit, quantity, product }) =>
            amountOf(
              unit === "PALLETS"
                ? words.pallets(quantity)
                : words.pieces(quantity, product.productId),
              product.name,
            ),
          ),
        ),
      /** Who gets it, or its number while nobody decided. */
      nameOf: (shipment: {
        readonly to: { readonly name: string } | null;
        readonly number: string;
      }) => shipment.to?.name ?? t("shipment", { number: shipment.number }),
      late: (leavesOn: string) => t("late", { days: -words.daysTo(leavesOn) }),
    };
  }, [t, words, format]);
}
