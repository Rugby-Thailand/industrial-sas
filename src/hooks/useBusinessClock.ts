"use client";

import { useFormatter, type DateTimeFormatOptions } from "next-intl";
import { useMemo, useSyncExternalStore } from "react";

import { businessClock } from "../../convex/model/finishedGoods/dailyHistory";

export type BusinessClock = ReturnType<typeof businessClock>;

/** Every minute, and when someone comes back to a page left open. */
function subscribe(refresh: () => void) {
  const whenVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  const timer = setInterval(refresh, 60_000);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", whenVisible);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", whenVisible);
  };
}

/** Text, so a page renders again only when what it reads has changed. */
function useClockText(read: () => string) {
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The organisation's own date, weekday and time, whatever the device is set
 * to. Re-read every minute and when the page is looked at again, so a page
 * left open moves to the new day after midnight. Undefined until the timezone
 * is known. A page that only needs the date uses `useBusinessDate`.
 */
export function useBusinessClock(timezone: string): BusinessClock;
export function useBusinessClock(
  timezone: string | undefined,
): BusinessClock | undefined;
export function useBusinessClock(timezone: string | undefined) {
  const text = useClockText(() =>
    timezone === undefined
      ? ""
      : JSON.stringify(businessClock(timezone, Date.now())),
  );
  return useMemo(
    () => (text ? (JSON.parse(text) as BusinessClock) : undefined),
    [text],
  );
}

/** Today for the organisation (`YYYY-MM-DD`); changes once a day. */
export function useBusinessDate(timezone: string): string;
export function useBusinessDate(
  timezone: string | undefined,
): string | undefined;
export function useBusinessDate(timezone: string | undefined) {
  return (
    useClockText(() =>
      timezone === undefined ? "" : businessClock(timezone, Date.now()).today,
    ) || undefined
  );
}

/** A business date (`YYYY-MM-DD`) in words, whatever the device's timezone. */
export function useBusinessDateText(
  options: DateTimeFormatOptions = { dateStyle: "medium" },
) {
  const format = useFormatter();
  return (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00Z`), {
      ...options,
      timeZone: "UTC",
    });
}
