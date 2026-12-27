import { addDays } from "../../../../convex/model/hr/calendar";
import type { HistoryLine } from "@/lib/convex/stockApi";

/** The round number above the highest column: 1, 2, 2.5 or 5, and zeros. */
export function niceTop(most: number): number {
  if (most <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 2.5, 5, 10]
    .map((step) => step * power)
    .find((top) => top >= most)!;
}

/** The kinds of the history, in the order of the day: in, inside, out. */
export const HISTORY_KINDS = [
  "RECEIVED",
  "PUT_AWAY",
  "MOVED",
  "SHIPPED",
  "ARRIVED",
  "SENT_TO_BUILDING",
  "CAME_FROM_BUILDING",
  "CUSTOMER_RETURN",
  "SUPPLIER_RETURN",
  "USED",
  "WRITTEN_OFF",
  "FOUND",
  "COUNTED",
  "HOLD",
  "CORRECTED",
  "PLANNED",
  "SETTINGS",
] as const satisfies readonly HistoryLine["kind"][];

export const PERIODS = ["any", "today", "week", "month", "days"] as const;
export type Period = (typeof PERIODS)[number];
export interface Days {
  readonly from?: string;
  readonly to?: string;
}
/** The days a period stands for. The last week is today and six before it. */
export function daysOf(period: Period, chosen: Days, today: string): Days {
  switch (period) {
    case "any":
      return {};
    case "today":
      return { from: today };
    case "week":
      return { from: addDays(today, -6) };
    case "month":
      return { from: addDays(today, -29) };
    case "days":
      return {
        ...(chosen.from ? { from: chosen.from } : {}),
        ...(chosen.to ? { to: chosen.to } : {}),
      };
  }
}
