"use client";

import type { ConvexReactClient } from "convex/react";
import { getFunctionName, makeFunctionReference } from "convex/server";
import { convexToJson, jsonToConvex, type Value } from "convex/values";
import { createContext, useContext, useEffect, useRef } from "react";

/** How long a query stays subscribed after its last reader unmounts. */
export const KEEP_WARM_MS = 120_000;
/** Most idle subscriptions one client keeps; the oldest goes first. */
export const MAX_WARM_QUERIES = 50;

type WatchingClient = Pick<ConvexReactClient, "watchQuery">;
type Entry = {
  readers: number;
  readonly stop: () => void;
  readonly failed: () => boolean;
  timer?: ReturnType<typeof setTimeout> | undefined;
};
const ignore = () => {};

/**
 * Keeps recently read Convex queries subscribed for a while after the last
 * component reading them unmounts, so Back to a page seen moments ago renders
 * its last live result at once instead of a skeleton. Each entry is a real
 * subscription: the server keeps it current, so a warm result is never older
 * than a mounted one. One instance belongs to one Convex client, and with it
 * to one Clerk session and organization; `dispose` ends every subscription.
 */
export class QueryKeepAlive {
  readonly #client: WatchingClient;
  readonly #ttlMs: number;
  readonly #maxIdle: number;
  readonly #entries = new Map<string, Entry>();
  // Idle keys in the order they went idle: the first is evicted first.
  readonly #idle = new Set<string>();
  #disposed = false;

  constructor(
    client: WatchingClient,
    {
      ttlMs = KEEP_WARM_MS,
      maxIdle = MAX_WARM_QUERIES,
    }: { readonly ttlMs?: number; readonly maxIdle?: number } = {},
  ) {
    this.#client = client;
    this.#ttlMs = ttlMs;
    this.#maxIdle = maxIdle;
  }

  /** Subscribed queries, read or idle. */
  get size(): number {
    return this.#entries.size;
  }

  /** Idle queries that no mounted component reads. */
  get idle(): number {
    return this.#idle.size;
  }

  /**
   * Holds `name(args)` subscribed while the returned release is pending. The
   * client dedupes it with the reader's own subscription, so this sends
   * nothing new; it only keeps the result once the reader goes.
   */
  retain(name: string, argsJson: string): () => void {
    if (this.#disposed) return ignore;
    const key = queryKey(name, argsJson);
    let entry = this.#entries.get(key);
    if (entry) {
      this.#wake(key, entry);
    } else {
      const watch = this.#client.watchQuery(
        makeFunctionReference<"query">(name),
        jsonToConvex(JSON.parse(argsJson)) as Record<string, Value>,
      );
      entry = {
        readers: 0,
        stop: watch.onUpdate(ignore),
        failed: () => {
          try {
            watch.localQueryResult();
            return false;
          } catch {
            return true;
          }
        },
      };
      this.#entries.set(key, entry);
    }
    entry.readers += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#release(key);
    };
  }

  /** Drops an idle query at once, as when its reader moved to other args. */
  discard(key: string): void {
    const entry = this.#entries.get(key);
    if (entry && entry.readers === 0) this.#evict(key, entry);
  }

  /** Ends every subscription; later calls do nothing. */
  dispose(): void {
    this.#disposed = true;
    for (const [key, entry] of this.#entries) this.#evict(key, entry);
  }

  #release(key: string) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    entry.readers -= 1;
    if (entry.readers > 0) return;
    // An error result is not kept: a remount retries it as it does today.
    if (entry.failed()) {
      this.#evict(key, entry);
      return;
    }
    entry.timer = setTimeout(() => this.#evict(key, entry), this.#ttlMs);
    this.#idle.add(key);
    for (const oldest of this.#idle) {
      if (this.#idle.size <= this.#maxIdle) break;
      const stale = this.#entries.get(oldest);
      if (stale) this.#evict(oldest, stale);
    }
  }

  #wake(key: string, entry: Entry) {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    this.#idle.delete(key);
  }

  #evict(key: string, entry: Entry) {
    this.#wake(key, entry);
    this.#entries.delete(key);
    entry.stop();
  }
}

export function queryKey(name: string, argsJson: string): string {
  return JSON.stringify([name, argsJson]);
}

export const QueryKeepAliveContext = createContext<QueryKeepAlive | null>(null);

/**
 * Registers a mounted query reader with the client's keep-alive. Unmounting
 * leaves the query warm; changing args or skipping drops the previous args at
 * once, so typing and minute clocks never pile up idle subscriptions. Without
 * a keep-alive provider (tests, previews) it does nothing.
 */
export function useKeepQueryWarm(
  query: Parameters<typeof getFunctionName>[0],
  args: Record<string, Value> | "skip" | undefined,
): void {
  const keepAlive = useContext(QueryKeepAliveContext);
  const name =
    keepAlive && args !== "skip" ? getFunctionName(query) : undefined;
  const argsJson =
    name === undefined || args === "skip"
      ? undefined
      : JSON.stringify(convexToJson(args ?? {}));
  const held = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!keepAlive) return;
    const previous = held.current;
    const key =
      name === undefined || argsJson === undefined
        ? undefined
        : queryKey(name, argsJson);
    held.current = key;
    const release =
      name === undefined || argsJson === undefined
        ? undefined
        : keepAlive.retain(name, argsJson);
    if (previous !== undefined && previous !== key) keepAlive.discard(previous);
    return release;
  }, [keepAlive, name, argsJson]);
}
