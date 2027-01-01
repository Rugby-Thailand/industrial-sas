"use client";

import { useLocale } from "next-intl";

import { dateFormat, intlLocale } from "@/lib/dateFormat";
import { useSalesFormat } from "../useSalesFormat";

/** "Fri 15 Jan": a delivery is planned by the day of the week. */
export function useOrderFormat() {
  const locale = useLocale();
  const format = useSalesFormat();
  const { today } = format;
  return {
    ...format,
    weekday: (date: string) => {
      const year = date.slice(0, 4);
      return dateFormat(intlLocale(locale), {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(today?.startsWith(year) ? {} : { year: "numeric" }),
        timeZone: "UTC",
      })
        .format(new Date(`${date}T00:00:00Z`))
        .replace(",", "");
    },
  };
}
export type OrderFormat = ReturnType<typeof useOrderFormat>;
