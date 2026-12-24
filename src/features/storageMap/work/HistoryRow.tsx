"use client";

import { useTranslations } from "next-intl";
import { ListRow } from "@/components/ui/ListRow";
import type { HistoryLine } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";

/** One change of the past: what, when, who, and whether it was undone. */
export function HistoryRow({ entry }: { readonly entry: HistoryLine }) {
  const t = useTranslations("StockWork.history");
  const { open } = useDesk();
  const { eventText, reasonText } = useStockTexts();
  const words = useWords();
  return (
    <ListRow
      title={<span className="font-normal">{eventText(entry.text)}</span>}
      facts={words.line(
        words.moment(entry.at),
        entry.by.name,
        entry.reason && reasonText(entry.reason),
        entry.undone && t("undone"),
      )}
      onOpen={() => open({ at: "entry", id: entry.id })}
    />
  );
}
