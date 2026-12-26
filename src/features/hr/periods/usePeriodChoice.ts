"use client";

import { useMemo, useState } from "react";

import { updateBrowserQuery } from "@/lib/browser/history";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";

import {
  groupMonths,
  monthToShow,
  placeToShow,
  type PeriodItem,
  type PeriodMonth,
} from "./month";

/**
 * The month and workplace on screen. A chosen workplace is kept in the
 * address, so a link, reload or Back from its fix shows it again; choosing
 * replaces the entry, so Back leaves the page.
 */
export function usePeriodChoice(
  rows: readonly PeriodItem[] | undefined,
  /** Every period is in `rows`; else the oldest month may be cut in two. */
  complete: boolean,
  today: string | undefined,
): {
  readonly months: readonly PeriodMonth[];
  readonly month: PeriodMonth | undefined;
  readonly chosen: PeriodItem | undefined;
  readonly choose: (periodId: string) => void;
} {
  const months = useMemo(() => {
    const groups = groupMonths(rows ?? []);
    return complete || groups.length < 2 ? groups : groups.slice(0, -1);
  }, [complete, rows]);
  const params = useQueryParams();
  const [picked, setPicked] = useUrlBackedState(
    params.toString(),
    params.get("period"),
  );
  // What the page opened on stays: closing it must not turn the page to
  // another month before the answer is read.
  const [first, setFirst] = useState<string | null>(null);
  const find = (id: string | null) => {
    if (id === null) return undefined;
    for (const month of months) {
      const chosen = month.periods.find((period) => period.id === id);
      if (chosen) return { month, chosen };
    }
    return undefined;
  };
  const start = monthToShow(months, today);
  const shown =
    find(picked) ??
    find(first) ??
    (start && { month: start, chosen: placeToShow(start) });
  if (first === null && shown) setFirst(shown.chosen.id);
  return {
    months,
    month: shown?.month,
    chosen: shown?.chosen,
    choose: (periodId) => {
      setPicked(periodId);
      updateBrowserQuery((query) => query.set("period", periodId), {
        mode: "replace",
      });
    },
  };
}
