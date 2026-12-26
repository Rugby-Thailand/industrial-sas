"use client";

import { useQuery, type OptionalRestArgsOrSkip } from "@/lib/convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import { useState, useSyncExternalStore } from "react";

// This is an invalidation token only. HR queries and every write still use
// authoritative server time; the browser cannot choose an attendance date.
const REFRESH_MS = 60_000;
const FOREGROUND_BURST_MS = 1_000;
let snapshot = 0;
let lastRefreshAt: number | undefined;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function refresh() {
  if (document.visibilityState === "hidden") return;
  // Browsers can dispatch focus and visibility in separate tasks. Keep the
  // first replacement alive through the return, including an adjacent tick.
  const now = Date.now();
  if (
    lastRefreshAt !== undefined &&
    now >= lastRefreshAt &&
    now - lastRefreshAt < FOREGROUND_BURST_MS
  ) {
    return;
  }
  // Whole minutes: a return within the same minute keeps every subscription.
  const minute = Math.floor(now / REFRESH_MS) * REFRESH_MS;
  if (minute === snapshot) return;
  lastRefreshAt = now;
  snapshot = minute;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    // A later visible tick can retry a replacement that never answered.
    timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
      lastRefreshAt = undefined;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    }
  };
}

const noSubscribe = () => () => {};
const getSnapshot = () => snapshot;
const getServerSnapshot = () => 0;

/**
 * Shared foreground and minute refresh for time-sensitive attendance reads.
 * With `refreshAt` (the server's next instant the answer can change without
 * a write) the token holds until a minute tick or foreground return at or
 * after it, so a read that only changes with the business date re-runs once
 * a day instead of every minute. A tick after a long absence is such a
 * return.
 */
export function useHrClockRefresh(
  enabled: boolean,
  refreshAt?: number | undefined,
): number {
  const live = useSyncExternalStore(
    enabled ? subscribe : noSubscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const [held, setHeld] = useState(live);
  const due = refreshAt === undefined || live >= refreshAt;
  if (due && held !== live) setHeld(live);
  return due ? live : held;
}

/** `refreshAt` of a tenant read's answer (`{ ok, value: { refreshAt } }`). */
export function answerRefreshAt(answer: unknown): number | undefined {
  if (typeof answer !== "object" || answer === null || !("value" in answer))
    return undefined;
  const { value } = answer;
  return typeof value === "object" &&
    value !== null &&
    "refreshAt" in value &&
    typeof value.refreshAt === "number"
    ? value.refreshAt
    : undefined;
}

/**
 * Refresh time-dependent HR reads (each minute, or at the answer's
 * `refreshAt`) while keeping the previous subscription live until its
 * replacement answers. A minute tick must not unmount a dirty editor.
 * Both subscriptions always use the caller's current args and Convex auth; no
 * cached result survives an identity, permission, filter or record change.
 *
 * A screen that shows several answers side by side passes them one clock of
 * its own as `refreshClock`, so that they are always of the same moment.
 */
export function useHrQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  refreshClock: boolean | number = true,
): FunctionReturnType<Query> | undefined {
  const enabled = refreshClock !== false && args !== "skip";
  const [refreshAt, setRefreshAt] = useState<number>();
  const own = useHrClockRefresh(enabled && refreshClock === true, refreshAt);
  const token = typeof refreshClock === "number" ? refreshClock : own;
  const [settledToken, setSettledToken] = useState(token);
  const previousArgs =
    args === "skip"
      ? "skip"
      : enabled
        ? { ...args, clockRefresh: settledToken }
        : args;
  const currentArgs =
    args === "skip" || !enabled || settledToken === token
      ? "skip"
      : { ...args, clockRefresh: token };
  // Convex models optional query arguments as a conditional rest tuple. Each
  // tuple here contains exactly the required args object (or its skip sentinel).
  const previous = useQuery(
    query,
    ...([previousArgs] as OptionalRestArgsOrSkip<Query>),
  );
  const current = useQuery(
    query,
    ...([currentArgs] as OptionalRestArgsOrSkip<Query>),
  );
  if (current !== undefined && settledToken !== token) setSettledToken(token);
  const answer = current ?? previous;
  const answerAt = answerRefreshAt(answer);
  if (answerAt !== refreshAt) setRefreshAt(answerAt);
  return answer;
}
