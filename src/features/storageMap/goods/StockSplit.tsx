"use client";

import { useTranslations } from "next-intl";
import { SplitBar } from "../parts/SplitBar";
import { useWords } from "../parts/useWords";

const TONES = {
  free: "one",
  booked: "two",
  onHold: "warning",
  expired: "danger",
  onTheWay: "neutral",
} as const;

/** What the pallets of a product are for, as one bar. */
export function StockSplit({
  parts,
}: {
  readonly parts: readonly {
    readonly key: keyof typeof TONES;
    readonly pallets: number;
  }[];
}) {
  const t = useTranslations("StockGoods.product.split");
  const words = useWords();
  return (
    <SplitBar
      parts={parts.map(({ key, pallets }) => ({
        key,
        label: t(key),
        share: pallets,
        figure: words.number(pallets),
        tone: TONES[key],
      }))}
    />
  );
}
