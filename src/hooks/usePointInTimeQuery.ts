"use client";

import { useConvex, type ConvexReactClient } from "convex/react";
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  type OptionalRestArgs,
} from "convex/server";
import { convexToJson, type Value } from "convex/values";
import { useCallback, useEffect, useRef, useState } from "react";

export interface UsePointInTimeQueryOptions {
  /**
   * Periodic background polling interval in milliseconds.
   * Polling is paused while `document.visibilityState === "hidden"`.
   */
  readonly refreshIntervalMs?: number | undefined;
  /**
   * Minimum elapsed time in milliseconds since the last completed fetch before
   * returning to a visible or focused tab triggers a background refresh.
   * Defaults to `refreshIntervalMs` when set.
   */
  readonly staleAfterMs?: number | undefined;
  /**
   * Lets a mount, poll or foreground refresh use another mount's result for
   * the same query and arguments on the same Convex client while it is
   * younger than this. Mounts always share a request still in flight; a
   * manual `refresh()` always asks the server.
   */
  readonly shareResultMs?: number | undefined;
}

export interface PointInTimeQueryResult<Result> {
  readonly data: Result | undefined;
  readonly loading: boolean;
  readonly error: unknown;
  readonly refresh: () => void;
}

interface QueryState<Result> {
  readonly key: string | null;
  readonly data: Result | undefined;
  readonly error: unknown;
  readonly loading: boolean;
}

interface SharedRequest {
  promise: Promise<unknown> | null;
  value: unknown;
  at: number;
  keepUntil: number;
}

// Per client: a new client (another identity or deployment) never sees the
// old one's results.
const sharedRequests = new WeakMap<
  ConvexReactClient,
  Map<string, SharedRequest>
>();

/**
 * Joins the request in flight for `key`, or reuses its result while younger
 * than `shareMs`; otherwise (and always when `fresh`) asks the server and
 * keeps the answer for the next caller.
 */
function sharedQuery(
  client: ConvexReactClient,
  key: string,
  shareMs: number,
  fresh: boolean,
  run: () => Promise<unknown>,
): Promise<{ readonly value: unknown; readonly at: number }> {
  let requests = sharedRequests.get(client);
  if (!requests) sharedRequests.set(client, (requests = new Map()));
  const now = Date.now();
  const known = requests.get(key);
  if (!fresh && known?.promise)
    return known.promise.then((value) => ({ value, at: known.at }));
  if (!fresh && known && now - known.at < shareMs)
    return Promise.resolve({ value: known.value, at: known.at });

  for (const [other, request] of requests)
    if (!request.promise && request.keepUntil <= now) requests.delete(other);
  const entry: SharedRequest = {
    promise: null,
    value: undefined,
    at: 0,
    keepUntil: 0,
  };
  const settle = () => {
    entry.promise = null;
    if (requests.get(key) === entry && entry.keepUntil <= Date.now())
      requests.delete(key);
  };
  entry.promise = run().then(
    (value) => {
      entry.value = value;
      entry.at = Date.now();
      entry.keepUntil = entry.at + shareMs;
      settle();
      return value;
    },
    (error: unknown) => {
      settle();
      throw error;
    },
  );
  requests.set(key, entry);
  return entry.promise.then((value) => ({ value, at: entry.at }));
}

function serializeRequestKey<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): string | null {
  if (args === "skip") return null;
  return `${getFunctionName(query)}:${JSON.stringify(convexToJson(args as Value))}`;
}

/**
 * Fetches a Convex query once via `useConvex().query(...)` instead of opening
 * a live reactive subscription. Clears data immediately when the query or
 * serialized arguments change, preserves previous data during same-argument
 * background refreshes, and optionally polls while visible or refreshes on
 * foreground return once stale. Mounts of the same query and arguments share
 * one request (see `shareResultMs`).
 */
export function usePointInTimeQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  options?: UsePointInTimeQueryOptions,
): PointInTimeQueryResult<FunctionReturnType<Query>> {
  type Result = FunctionReturnType<Query>;

  const convex = useConvex();
  const requestKey = serializeRequestKey(query, args);
  const refreshIntervalMs = options?.refreshIntervalMs;
  const staleAfterMs = options?.staleAfterMs ?? refreshIntervalMs;
  const shareResultMsRef = useRef(0);
  shareResultMsRef.current = options?.shareResultMs ?? 0;

  const convexRef = useRef(convex);
  convexRef.current = convex;
  const queryRef = useRef(query);
  queryRef.current = query;
  const argsRef = useRef(args);
  argsRef.current = args;

  const generationRef = useRef(0);
  const inFlightRef = useRef(false);
  const lastCompletedRef = useRef<{ key: string | null; at: number | null }>({
    key: null,
    at: null,
  });
  const executeRef = useRef<((manual: boolean) => void) | null>(null);

  const [state, setState] = useState<QueryState<Result>>(() => ({
    key: requestKey,
    data: undefined,
    error: undefined,
    loading: requestKey !== null,
  }));

  if (state.key !== requestKey) {
    setState({
      key: requestKey,
      data: undefined,
      error: undefined,
      loading: requestKey !== null,
    });
  }

  const refresh = useCallback(() => {
    executeRef.current?.(true);
  }, []);

  useEffect(() => {
    generationRef.current += 1;
    inFlightRef.current = false;

    if (requestKey === null) {
      executeRef.current = null;
      lastCompletedRef.current = { key: null, at: null };
      return;
    }

    const activeKey = requestKey;
    const activeQuery = queryRef.current;
    const activeArgs = argsRef.current as FunctionArgs<Query>;
    lastCompletedRef.current = { key: activeKey, at: null };

    const execute = (manual: boolean) => {
      if (!manual && inFlightRef.current) return;
      const generation = ++generationRef.current;
      inFlightRef.current = true;

      if (manual) {
        setState((previous) => {
          if (previous.key !== activeKey) {
            return {
              key: activeKey,
              data: undefined,
              error: undefined,
              loading: true,
            };
          }
          if (previous.error === undefined && previous.data !== undefined) {
            return previous;
          }
          return { ...previous, error: undefined, loading: true };
        });
      }

      void (async () => {
        try {
          const client = convexRef.current;
          const { value, at } = await sharedQuery(
            client,
            activeKey,
            shareResultMsRef.current,
            manual,
            () =>
              client.query(
                activeQuery,
                ...([activeArgs] as OptionalRestArgs<Query>),
              ),
          );
          if (generationRef.current !== generation) return;
          inFlightRef.current = false;
          lastCompletedRef.current = { key: activeKey, at };
          setState({
            key: activeKey,
            data: value as Result,
            error: undefined,
            loading: false,
          });
        } catch (err) {
          if (generationRef.current !== generation) return;
          inFlightRef.current = false;
          setState((previous) =>
            previous.key === activeKey
              ? { ...previous, error: err, loading: false }
              : {
                  key: activeKey,
                  data: undefined,
                  error: err,
                  loading: false,
                },
          );
        }
      })();
    };

    executeRef.current = execute;
    execute(false);

    return () => {
      generationRef.current += 1;
      inFlightRef.current = false;
      executeRef.current = null;
    };
  }, [requestKey]);

  useEffect(() => {
    if (requestKey === null) return;

    const timer =
      refreshIntervalMs !== undefined && refreshIntervalMs > 0
        ? setInterval(() => {
            if (document.visibilityState !== "hidden") {
              executeRef.current?.(false);
            }
          }, refreshIntervalMs)
        : undefined;

    const onForeground = () => {
      if (document.visibilityState === "hidden") return;
      if (staleAfterMs === undefined || staleAfterMs < 0) return;
      const last = lastCompletedRef.current;
      if (last.key !== requestKey || last.at === null) return;
      if (Date.now() - last.at >= staleAfterMs) {
        executeRef.current?.(false);
      }
    };

    if (staleAfterMs !== undefined && staleAfterMs >= 0) {
      document.addEventListener("visibilitychange", onForeground);
      window.addEventListener("focus", onForeground);
    }

    return () => {
      if (timer !== undefined) clearInterval(timer);
      if (staleAfterMs !== undefined && staleAfterMs >= 0) {
        document.removeEventListener("visibilitychange", onForeground);
        window.removeEventListener("focus", onForeground);
      }
    };
  }, [requestKey, refreshIntervalMs, staleAfterMs]);

  const active = state.key === requestKey;
  return {
    data: active ? state.data : undefined,
    loading:
      requestKey !== null &&
      (!active || (state.loading && state.data === undefined)),
    error: active ? state.error : undefined,
    refresh,
  };
}
