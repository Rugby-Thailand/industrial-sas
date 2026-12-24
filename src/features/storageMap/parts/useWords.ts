"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo } from "react";
import { useDesk } from "../desk/DeskContext";

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Names, days and amounts, said the same way on every page. */
export function useWords() {
  const t = useTranslations("StockMap.words");
  const format = useFormatter();
  const { board, today } = useDesk();
  const { products, stock } = board;
  return useMemo(() => {
    /** An ISO day: "Today", "Tomorrow", "Mon 5 Jan", with the year if another. */
    const day = (iso: string) => {
      const away = daysBetween(today, iso);
      if (away === 0) return t("today");
      if (away === 1) return t("tomorrow");
      if (away === -1) return t("yesterday");
      return format.dateTime(new Date(`${iso}T00:00:00Z`), {
        timeZone: "UTC",
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
      });
    };
    return {
      day,
      /** A moment, with the time: "14:05" today, else "3 Jan, 14:05". */
      moment: (at: number) => {
        const date = new Date(at);
        const recent = Date.now() - at < DAY_MS;
        return format.dateTime(date, {
          hour: "2-digit",
          minute: "2-digit",
          ...(recent ? {} : { day: "numeric", month: "short" }),
        });
      },
      /** Days until an ISO day; less than nothing is past. */
      daysTo: (iso: string) => daysBetween(today, iso),
      number: (value: number) => format.number(value),
      days: (count: number) => t("days", { count }),
      pallets: (count: number) => t("pallets", { count }),
      spots: (count: number) => t("spots", { count }),
      pieces: (count: number, productId?: string) => {
        const unit = productId && products.get(productId)?.unit;
        return unit
          ? `${format.number(count)} ${unit}`
          : t("pieces", { count });
      },
      /** Whole mm as metres: "1.2 × 1 m". */
      size: (w: number, d: number, h?: number | null) =>
        h
          ? t("size3", {
              w: format.number(w / 1000),
              d: format.number(d / 1000),
              h: format.number(h / 1000),
            })
          : t("size2", {
              w: format.number(w / 1000),
              d: format.number(d / 1000),
            }),
      money: (value: number) =>
        format.number(value, {
          style: "currency",
          currency: "THB",
          maximumFractionDigits: value >= 1000 ? 0 : 2,
        }),
      product: (id: string) => products.get(id)?.name ?? t("unknownProduct"),
      place: (id: string) => stock.byId.get(id)?.place.code ?? t("otherPlace"),
      /** Storage conditions: "DRY" is a dry area, "" is not set. */
      condition: (code: string) => t("condition", { code: code || "NONE" }),
      /** Facts on one line. */
      line: (...facts: readonly (string | false | null | undefined)[]) =>
        facts.filter(Boolean).join(" · "),
    };
  }, [t, format, products, stock, today]);
}
export type Words = ReturnType<typeof useWords>;
