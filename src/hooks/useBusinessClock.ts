"use client";

import { useFormatter, type DateTimeFormatOptions } from "next-intl";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { businessClock } from "../../convex/model/finishedGoods/dailyHistory";

export type BusinessClock = ReturnType<typeof businessClock>;

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const BOUNDARY_MARGIN_MS = 250;

/**
 * Shared minute ticker: one interval and one focus/visibility listener pair
 * serve every mounted `useBusinessClock` consumer on the page.
 */
const minuteListeners = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | null = null;
let minuteStopWindow: (() => void) | null = null;

function notifyMinute() {
  for (const listener of minuteListeners) listener();
}

/** For a label that says how long something takes, without a clock of its own. */
export function subscribeMinute(refresh: () => void) {
  minuteListeners.add(refresh);
  if (minuteListeners.size === 1) {
    const whenVisible = () => {
      if (document.visibilityState === "visible") notifyMinute();
    };
    minuteTimer = setInterval(notifyMinute, MINUTE_MS);
    window.addEventListener("focus", notifyMinute);
    document.addEventListener("visibilitychange", whenVisible);
    minuteStopWindow = () => {
      window.removeEventListener("focus", notifyMinute);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }
  return () => {
    minuteListeners.delete(refresh);
    if (minuteListeners.size === 0) {
      if (minuteTimer !== null) {
        clearInterval(minuteTimer);
        minuteTimer = null;
      }
      minuteStopWindow?.();
      minuteStopWindow = null;
    }
  };
}

/**
 * Shared midnight ticker per timezone: wakes at the organisation's local
 * midnight (and on focus/visibility return) instead of polling every minute.
 */
interface DayChannel {
  readonly listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  stopWindow: (() => void) | null;
}

const dayChannels = new Map<string, DayChannel>();

function msUntilNextLocalMidnight(timezone: string, now: number): number {
  const { time } = businessClock(timezone, now);
  const [hStr, mStr] = time.split(":");
  const hours = Number(hStr) || 0;
  const minutes = Number(mStr) || 0;
  const elapsedMinutes = hours * 60 + minutes;
  const remainingMinutes = Math.max(1, DAY_MINUTES - elapsedMinutes);
  const intoMinuteMs = now % MINUTE_MS;
  // Cap at 6h so DST transitions never overshoot midnight by an hour.
  return Math.min(
    remainingMinutes * MINUTE_MS - intoMinuteMs + BOUNDARY_MARGIN_MS,
    6 * 60 * MINUTE_MS,
  );
}

function subscribeDay(timezone: string | undefined, refresh: () => void) {
  if (timezone === undefined) return () => {};
  let channel = dayChannels.get(timezone);
  if (!channel) {
    channel = { listeners: new Set(), timer: null, stopWindow: null };
    dayChannels.set(timezone, channel);
  }
  const active = channel;
  active.listeners.add(refresh);
  if (active.listeners.size === 1) {
    const notify = () => {
      for (const listener of active.listeners) listener();
    };
    const arm = () => {
      if (active.timer !== null) clearTimeout(active.timer);
      active.timer = setTimeout(
        () => {
          notify();
          if (active.listeners.size > 0) arm();
        },
        msUntilNextLocalMidnight(timezone, Date.now()),
      );
    };
    const recheck = () => {
      notify();
      if (active.listeners.size > 0) arm();
    };
    const whenVisible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    arm();
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", whenVisible);
    active.stopWindow = () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }
  return () => {
    active.listeners.delete(refresh);
    if (active.listeners.size === 0) {
      if (active.timer !== null) {
        clearTimeout(active.timer);
        active.timer = null;
      }
      active.stopWindow?.();
      active.stopWindow = null;
      dayChannels.delete(timezone);
    }
  };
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
  const read = useCallback(
    () =>
      timezone === undefined
        ? ""
        : JSON.stringify(businessClock(timezone, Date.now())),
    [timezone],
  );
  const text = useSyncExternalStore(subscribeMinute, read, read);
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
  const subscribe = useCallback(
    (refresh: () => void) => subscribeDay(timezone, refresh),
    [timezone],
  );
  const read = useCallback(
    () =>
      timezone === undefined ? "" : businessClock(timezone, Date.now()).today,
    [timezone],
  );
  return useSyncExternalStore(subscribe, read, read) || undefined;
}

const DEFAULT_DATE_OPTIONS: DateTimeFormatOptions = { dateStyle: "medium" };

/** A business date (`YYYY-MM-DD`) in words, whatever the device's timezone. */
export function useBusinessDateText(
  options: DateTimeFormatOptions = DEFAULT_DATE_OPTIONS,
) {
  const format = useFormatter();
  const key = JSON.stringify(options);
  return useCallback(
    (date: string) =>
      format.dateTime(new Date(`${date}T00:00:00Z`), {
        ...(JSON.parse(key) as DateTimeFormatOptions),
        timeZone: "UTC",
      }),
    [format, key],
  );
}
