"use client";
import { useRef } from "react";
import { drafts, sessionDrafts } from "@/lib/browser/storage";
import { createRequestIdentityRegistry } from "./requestIdentityRegistry";

/**
 * durable: also stored per scope, so a remount recovers the ID.
 * ephemeral: in memory only; a remount mints a new ID.
 */
export type RequestIdentityPolicy = "durable" | "ephemeral";
/**
 * Where durable IDs are stored. local: shared by the origin's tabs. session:
 * this tab's own, kept through a reload but lost when the tab closes, so it
 * suits only commands the server also protects (a creation identity or an
 * expected version).
 */
export type RequestIdentityStorage = "local" | "session";
type Store = typeof drafts;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Measured from the last request() call. The server keeps a receipt for
 * IDEMPOTENCY_RETENTION_MS (30 days) from its commit, which follows that call;
 * the 7-day margin covers a commit delayed by an offline tab. Past its receipt
 * the server treats an ID as fresh, so a command resent from storage (see
 * resume) needs business protection of its own: a durable creation identity
 * or an expected version.
 */
export const REQUEST_ID_RETENTION_MS = 37 * DAY_MS;
/**
 * The document stays the pre-pilot flat `{ [command key]: id }` map, so tabs
 * still running an older bundle read and write it during a rollout. Mint
 * times live under one reserved entry that older bundles preserve and ignore.
 */
const MINTED = "@minted";
const ID_PATTERN = /^[0-9a-f-]{36}$/;
type Requests = Record<string, { readonly id: string; readonly at: number }>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** undefined means unreadable, never an empty/fresh recovery document. */
function readRequests(store: Store, scope: string): Requests | undefined {
  const now = Date.now();
  return store.read(
    `fg-requests:${scope}`,
    (value, present): Requests | undefined => {
      if (!present) return {};
      if (!isRecord(value)) return undefined;
      const minted = isRecord(value[MINTED]) ? value[MINTED] : {};
      const requests: Requests = {};
      for (const [key, id] of Object.entries(value)) {
        if (typeof id !== "string" || !ID_PATTERN.test(id)) continue;
        // An entry an older bundle wrote counts as fresh until this bundle
        // next writes the scope.
        const at = typeof minted[key] === "number" ? minted[key] : now;
        if (now - at < REQUEST_ID_RETENTION_MS) requests[key] = { id, at };
      }
      return requests;
    },
    undefined,
  );
}

const sessionListeners = new Set<() => void>();
/**
 * Called after this document changes a per-tab store. Those changes raise no
 * storage event, so a retired request reaches its subscribers this way.
 */
export function subscribeToSessionRequests(listener: () => void) {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

function writeRequests(store: Store, scope: string, requests: Requests) {
  const entries = Object.entries(requests);
  const written = entries.length
    ? store.write(`fg-requests:${scope}`, {
        ...Object.fromEntries(entries.map(([key, { id }]) => [key, id])),
        [MINTED]: Object.fromEntries(entries.map(([key, { at }]) => [key, at])),
      })
    : store.remove(`fg-requests:${scope}`);
  if (store === sessionDrafts)
    for (const listener of sessionListeners) listener();
  return written;
}

type ScopeState = {
  readonly scope: string | undefined;
  readonly registry: ReturnType<typeof createRequestIdentityRegistry>;
  /** Durable keys this mount dispatched, with the ID it sent. */
  readonly used: Map<string, string>;
};

export function useRequestIdentity(
  scope?: string,
  storage: RequestIdentityStorage = "local",
) {
  const store = storage === "session" ? sessionDrafts : drafts;
  const state = useRef<ScopeState | null>(null);
  const current = () => {
    if (!state.current || state.current.scope !== scope)
      state.current = {
        scope,
        registry: createRequestIdentityRegistry(),
        used: new Map(),
      };
    return state.current;
  };
  const request = (key: string, policy: RequestIdentityPolicy = "durable") => {
    const { registry, used } = current();
    if (policy === "ephemeral" || !scope) return registry.request(key);
    const saved = readRequests(store, scope);
    const stored = saved && Object.hasOwn(saved, key) ? saved[key] : undefined;
    // A live ID is pinned for this mount; storage only recovers after remount.
    const id = registry.request(key, { read: () => stored?.id ?? null });
    used.set(key, id);
    // Each request() restarts retention; another tab's ID for the key is kept.
    if (saved && (!stored || stored.id === id))
      writeRequests(store, scope, { ...saved, [key]: { id, at: Date.now() } });
    return id;
  };
  /**
   * Retire one key, or after success every key this mount dispatched. Storage
   * changes only for this mount's own durable IDs; ephemeral keys, IDs another
   * tab replaced and unreadable documents are left alone. A late call from
   * an earlier scope leaves the current scope's requests alone.
   */
  const clearRequests = (key?: string) => {
    if (state.current && state.current.scope !== scope) return false;
    const { registry, used } = current();
    const retired = [...used].filter(
      ([entry]) => key === undefined || entry === key,
    );
    if (key === undefined) registry.clear();
    else registry.forget(key);
    for (const [entry] of retired) used.delete(entry);
    if (!scope || !retired.length) return true;
    const saved = readRequests(store, scope);
    if (saved === undefined) return false;
    const owned = retired.filter(([entry, id]) => saved[entry]?.id === id);
    if (!owned.length) return true;
    for (const [entry] of owned) delete saved[entry];
    return writeRequests(store, scope, saved);
  };
  /**
   * Stored durable keys not yet retired, with their IDs: sent by this or an
   * earlier mount (or, in local storage, another tab). Undefined while
   * storage is unreadable.
   */
  const pending = (): Readonly<Record<string, string>> | undefined => {
    const saved = scope ? readRequests(store, scope) : {};
    return (
      saved &&
      Object.fromEntries(
        Object.entries(saved).map(([key, { id }]) => [key, id]),
      )
    );
  };
  /**
   * Adopt a stored request to resend it exactly. True only while storage
   * still holds this ID for the key: an unreadable store proves nothing.
   * Never mints an ID or restarts retention; clearRequests then retires it
   * like a sent one.
   */
  const resume = (key: string, id: string): boolean => {
    if (!scope || readRequests(store, scope)?.[key]?.id !== id) return false;
    const { registry, used } = current();
    registry.forget(key);
    registry.request(key, { read: () => id });
    used.set(key, id);
    return true;
  };
  return { request, clearRequests, pending, resume };
}
