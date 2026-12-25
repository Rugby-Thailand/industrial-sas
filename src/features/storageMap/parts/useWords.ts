"use client";

import {
  useFormatter,
  useLocale,
  useTimeZone,
  useTranslations,
} from "next-intl";
import { useMemo } from "react";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { businessDateIn, dateFormat, intlLocale } from "@/lib/dateFormat";
import { sharedUnit } from "../../../../convex/model/stock/amounts";
import { useDesk } from "../desk/DeskContext";

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Names, days and amounts, said the same way on every page. */
export function useWords() {
  const t = useTranslations("StockMap.words");
  const format = useFormatter();
  const locale = useLocale();
  const timeZone = useTimeZone() ?? DEFAULT_TIME_ZONE;
  const { board, today } = useDesk();
  const { products, productsLoading, stock } = board;
  return useMemo(() => {
    const dated = (at: Date, options: Intl.DateTimeFormatOptions) =>
      dateFormat(intlLocale(locale), options).format(at);
    const yearOf = (iso: string) =>
      iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const };
    /** An ISO day: "Today", "Tomorrow", "Mon 5 Jan", with the year if another. */
    const day = (iso: string) => {
      const away = daysBetween(today, iso);
      if (away === 0) return t("today");
      if (away === 1) return t("tomorrow");
      if (away === -1) return t("yesterday");
      return dated(new Date(`${iso}T00:00:00Z`), {
        timeZone: "UTC",
        weekday: "short",
        day: "numeric",
        month: "short",
        ...yearOf(iso),
      });
    };
    /** Whole mm as metres. Nobody measures a floor to the millimetre. */
    const metres = (mm: number) =>
      format.number(mm / 1000, { maximumFractionDigits: 2 });
    return {
      day,
      /** A moment: "14:05" today, else "3 Jan, 14:05". */
      moment: (at: number) => {
        // Twenty hours ago can be yesterday, so it is the day that counts.
        const that = businessDateIn(at, timeZone);
        return dated(new Date(at), {
          timeZone,
          hourCycle: "h23",
          hour: "2-digit",
          minute: "2-digit",
          ...(that === today ? {} : { day: "numeric", month: "short" }),
          ...yearOf(that),
        });
      },
      /** Days until an ISO day; less than nothing is past. */
      daysTo: (iso: string) => daysBetween(today, iso),
      number: (value: number) => format.number(value),
      /** The unit of all these products, for a sentence about their amount. */
      unitOf: (productIds: Iterable<string>) =>
        sharedUnit([...productIds].map((id) => products.get(id)?.unit ?? "")),
      days: (count: number) => t("days", { count }),
      /** "12 d", where a bar or an icon says what it is about. */
      daysShort: (count: number) => t("daysShort", { count }),
      pallets: (count: number) => t("pallets", { count }),
      spots: (count: number) => t("spots", { count }),
      pieces: (count: number, productId?: string) => {
        const unit = productId && products.get(productId)?.unit;
        return unit
          ? `${format.number(count)} ${unit}`
          : t("pieces", { count });
      },
      metres,
      /** Whole mm as metres: "1.2 × 1 m". */
      size: (w: number, d: number, h?: number | null) =>
        h
          ? t("size3", { w: metres(w), d: metres(d), h: metres(h) })
          : t("size2", { w: metres(w), d: metres(d) }),
      money: (value: number) =>
        format.number(value, {
          style: "currency",
          currency: "THB",
          maximumFractionDigits: value >= 1000 ? 0 : 2,
        }),
      product: (id: string) =>
        products.get(id)?.name ??
        t(productsLoading ? "productLoading" : "unknownProduct"),
      place: (id: string) => stock.byId.get(id)?.place.code ?? t("otherPlace"),
      /** Storage conditions: "DRY" is a dry area, "" is not set. */
      condition: (code: string) =>
        t("condition", {
          code: code === "NORMAL" ? "AMBIENT" : code || "NONE",
        }),
      /** Facts on one line. */
      line: (...facts: readonly (string | false | null | undefined)[]) =>
        facts.filter(Boolean).join(" · "),
    };
  }, [t, format, locale, timeZone, products, productsLoading, stock, today]);
}
