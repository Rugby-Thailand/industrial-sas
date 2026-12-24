"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/** A signed link works for at least an hour; ask again before that. */
const RENEW_MS = 50 * 60_000;
const CHECK_MS = 60_000;
/** New links for a file that will not open, before giving up on it. */
const MAX_REPLACED = 3;
/** Consecutive failed signing attempts before stopping automatic retries. */
const MAX_FAILED = 5;
/** Cap cross-mount cached scopes so long sessions stay bounded in memory. */
const MAX_CACHED_SCOPES = 50;

type Signed =
  | {
      readonly ok: true;
      readonly value: readonly {
        readonly documentId: string;
        readonly url: string;
      }[];
    }
  | { readonly ok: false };

/** The last time a file's link was asked for, and when to ask again. */
interface Asked {
  readonly token: number;
  readonly at: number;
  readonly due: number;
  readonly failures: number;
}

interface StoredLink {
  readonly url: string;
  readonly at: number;
  readonly due: number;
}

const EMPTY_LINKS: ReadonlyMap<string, string> = new Map();

/**
 * Shared signed-link registry backed by `useSyncExternalStore`.
 * - Shared scopes (`cacheKey` provided) survive tab switches/remounts up to `RENEW_MS`.
 * - Private scopes (no `cacheKey`) drop removed IDs immediately and clear on unmount.
 * - Snapshot reads filter expired entries synchronously so expired URLs are never
 *   committed to the DOM while a renewal is in flight.
 */
class SignedLinksRegistry {
  private shared = new Map<string, Map<string, StoredLink>>();
  private privateBuckets = new Map<string, Map<string, StoredLink>>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private bucket(scope: string, shared: boolean) {
    return (shared ? this.shared : this.privateBuckets).get(scope);
  }

  readValid(
    scope: string,
    shared: boolean,
    ids: readonly string[],
    now: number,
  ) {
    const result = new Map<string, StoredLink>();
    const entries = this.bucket(scope, shared);
    if (!entries) return result;
    for (const id of ids) {
      const entry = entries.get(id);
      if (entry && entry.due > now) result.set(id, entry);
      else if (entry) entries.delete(id);
    }
    return result;
  }

  write(
    scope: string,
    shared: boolean,
    items: readonly (readonly [string, StoredLink])[],
  ) {
    if (items.length === 0) return;
    const store = shared ? this.shared : this.privateBuckets;
    let entries = store.get(scope);
    if (!entries) {
      if (shared && store.size >= MAX_CACHED_SCOPES) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      entries = new Map();
      store.set(scope, entries);
    }
    for (const [id, entry] of items) entries.set(id, entry);
    this.notify();
  }

  evict(scope: string, shared: boolean, id: string) {
    const entries = this.bucket(scope, shared);
    if (entries?.delete(id)) this.notify();
  }

  prunePrivate(scope: string, shown: ReadonlySet<string>) {
    const entries = this.privateBuckets.get(scope);
    if (!entries) return;
    let removed = false;
    for (const id of entries.keys()) {
      if (!shown.has(id)) {
        entries.delete(id);
        removed = true;
      }
    }
    if (removed) this.notify();
  }

  dropPrivate(scope: string) {
    if (this.privateBuckets.delete(scope)) this.notify();
  }

  clearShared() {
    if (this.shared.size > 0) {
      this.shared.clear();
      this.notify();
    }
  }

  snapshot(
    scope: string,
    shared: boolean,
    wanted: string,
    cached: {
      version: number;
      scope: string;
      shared: boolean;
      wanted: string;
      earliestDue: number;
      map: ReadonlyMap<string, string>;
    },
  ): ReadonlyMap<string, string> {
    const now = Date.now();
    if (
      cached.version === this.version &&
      cached.scope === scope &&
      cached.shared === shared &&
      cached.wanted === wanted &&
      now < cached.earliestDue
    )
      return cached.map;
    const entries = this.bucket(scope, shared);
    if (!wanted || !entries || entries.size === 0) {
      cached.version = this.version;
      cached.scope = scope;
      cached.shared = shared;
      cached.wanted = wanted;
      cached.earliestDue = Number.POSITIVE_INFINITY;
      cached.map = EMPTY_LINKS;
      return EMPTY_LINKS;
    }
    const next = new Map<string, string>();
    let earliestDue = Number.POSITIVE_INFINITY;
    for (const id of wanted.split("\0")) {
      const entry = entries.get(id);
      if (entry && entry.due > now) {
        next.set(id, entry.url);
        if (entry.due < earliestDue) earliestDue = entry.due;
      }
    }
    cached.version = this.version;
    cached.scope = scope;
    cached.shared = shared;
    cached.wanted = wanted;
    cached.earliestDue = earliestDue;
    cached.map = next.size > 0 ? next : EMPTY_LINKS;
    return cached.map;
  }
}

const registry = new SignedLinksRegistry();

/** Clear cached signed links (for test isolation or session sign-out). */
export function clearSignedLinksCache() {
  registry.clearShared();
}

/**
 * Links to private files on screen, by ID. Each is signed once when it first
 * shows, renewed before it ends, and asked for again a minute after a failure.
 * Only the newest answer for a file counts, and a file that is no longer shown
 * is forgotten. `invalidate` asks for a new link when one does not open.
 *
 * Pass a user- and tenant-scoped `cacheKey` (e.g. `${orgId}:${userId}:${customerId}`)
 * to reuse still-valid links across tab switches and remounts without re-signing.
 */
export function useSignedLinks(
  ids: readonly string[],
  sign: (ids: readonly string[]) => Promise<Signed>,
  cacheKey?: string,
): {
  readonly links: ReadonlyMap<string, string>;
  readonly invalidate: (id: string) => void;
} {
  const privateScope = useId();
  const shared = cacheKey !== undefined;
  const scope = cacheKey ?? privateScope;
  const uniqueIds = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const wanted = uniqueIds.join("\0");
  const snapshotCache = useRef({
    version: -1,
    scope: "",
    shared: false,
    wanted: "",
    earliestDue: 0,
    map: EMPTY_LINKS,
  });
  const getSnapshot = useCallback(
    () => registry.snapshot(scope, shared, wanted, snapshotCache.current),
    [scope, shared, wanted],
  );
  const links = useSyncExternalStore(
    registry.subscribe,
    getSnapshot,
    () => EMPTY_LINKS,
  );

  const asked = useRef(new Map<string, Asked>());
  const replaced = useRef(new Map<string, number>());
  const lastScope = useRef(scope);
  const lastToken = useRef(0);
  const live = useRef(false);
  const signLatest = useRef(sign);
  const scopeRef = useRef({ scope, shared });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [round, setRound] = useState(0);

  const scheduleNext = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!live.current) return;
    let earliest = Number.POSITIVE_INFINITY;
    for (const entry of asked.current.values()) {
      if (entry.failures < MAX_FAILED && entry.due < earliest)
        earliest = entry.due;
    }
    if (!Number.isFinite(earliest)) return;
    const delay = Math.max(0, earliest - Date.now());
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (live.current) setRound((count) => count + 1);
    }, delay);
  }, []);

  useEffect(() => {
    signLatest.current = sign;
    scopeRef.current = { scope, shared };
  });

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      registry.dropPrivate(privateScope);
    };
  }, [privateScope]);

  useEffect(() => {
    const activeScope = scope;
    const activeShared = shared;
    if (lastScope.current !== activeScope) {
      asked.current.clear();
      replaced.current.clear();
      lastScope.current = activeScope;
    }

    const now = Date.now();
    const shownList = wanted ? wanted.split("\0") : [];
    const shown = new Set(shownList);
    const requests = asked.current;
    for (const id of requests.keys()) {
      if (!shown.has(id)) {
        requests.delete(id);
        replaced.current.delete(id);
      }
    }
    if (!activeShared) registry.prunePrivate(activeScope, shown);

    if (shownList.length === 0) {
      scheduleNext();
      return;
    }

    // Seed `asked` from valid cached entries so they are not re-signed.
    const valid = registry.readValid(activeScope, activeShared, shownList, now);
    for (const [id, entry] of valid) {
      if (!requests.has(id)) {
        const token = (lastToken.current += 1);
        requests.set(id, {
          token,
          at: entry.at,
          due: entry.due,
          failures: 0,
        });
      }
    }

    const due = shownList.filter((id) => {
      const entry = requests.get(id);
      if (!entry) return true;
      return entry.failures < MAX_FAILED && entry.due <= now;
    });
    if (due.length === 0) {
      scheduleNext();
      return;
    }
    const token = (lastToken.current += 1);
    for (const id of due) {
      const prior = requests.get(id);
      requests.set(id, {
        token,
        at: now,
        due: now + RENEW_MS,
        failures: prior?.failures ?? 0,
      });
    }
    scheduleNext();
    /** The files this answer is still the newest one for in the same scope. */
    const current = () =>
      live.current &&
      scopeRef.current.scope === activeScope &&
      scopeRef.current.shared === activeShared
        ? due.filter((id) => requests.get(id)?.token === token)
        : [];
    const again = (missing: readonly string[]) => {
      const retryAt = Date.now() + CHECK_MS;
      for (const id of missing) {
        const prior = requests.get(id);
        requests.set(id, {
          token,
          at: now,
          due: retryAt,
          failures: (prior?.failures ?? 0) + 1,
        });
      }
      scheduleNext();
    };
    signLatest.current(due).then(
      (outcome) => {
        const waiting = current();
        if (!outcome.ok) return again(waiting);
        const urls = new Map(
          outcome.value.map(({ documentId, url }) => [documentId, url]),
        );
        const missing = waiting.filter((id) => !urls.has(id));
        if (missing.length > 0) again(missing);
        const signed = waiting.filter((id) => urls.has(id));
        if (signed.length) {
          const validUntil = now + RENEW_MS;
          const entries: [string, StoredLink][] = [];
          for (const id of signed) {
            const url = urls.get(id)!;
            requests.set(id, {
              token,
              at: now,
              due: validUntil,
              failures: 0,
            });
            entries.push([id, { url, at: now, due: validUntil }]);
          }
          registry.write(activeScope, activeShared, entries);
          scheduleNext();
        }
      },
      () => again(current()),
    );
  }, [wanted, round, scope, shared, scheduleNext]);

  const invalidate = useCallback(
    (id: string) => {
      const last = asked.current.get(id);
      const count = replaced.current.get(id) ?? 0;
      const now = Date.now();
      // A file that can't be opened at all must not be asked for in a loop: a
      // link that is only just signed waits for the next check.
      if (!last || last.due <= now || count >= MAX_REPLACED) return;
      replaced.current.set(id, count + 1);
      const readyAt = Math.max(now, last.at + CHECK_MS);
      asked.current.set(id, { ...last, due: readyAt, failures: 0 });
      if (now - last.at >= CHECK_MS) {
        registry.evict(scopeRef.current.scope, scopeRef.current.shared, id);
        setRound((rounds) => rounds + 1);
      } else {
        scheduleNext();
      }
    },
    [scheduleNext],
  );
  return { links, invalidate };
}
