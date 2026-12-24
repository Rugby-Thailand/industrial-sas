"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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

interface CachedLink {
  readonly url: string;
  readonly at: number;
  readonly due: number;
}

const linkCache = new Map<string, Map<string, CachedLink>>();

/** Clear cached signed links (for test isolation or session sign-out). */
export function clearSignedLinksCache() {
  linkCache.clear();
}

function cachedUrl(scope: string | undefined, id: string): string | undefined {
  return scope ? linkCache.get(scope)?.get(id)?.url : undefined;
}

function readCache(
  scope: string | undefined,
  ids: readonly string[],
  now: number,
) {
  const result = new Map<string, CachedLink>();
  if (!scope) return result;
  const bucket = linkCache.get(scope);
  if (!bucket) return result;
  for (const id of ids) {
    const entry = bucket.get(id);
    if (entry && entry.due > now) result.set(id, entry);
    else if (entry) bucket.delete(id);
  }
  return result;
}

function writeCache(scope: string | undefined, id: string, entry: CachedLink) {
  if (!scope) return;
  let bucket = linkCache.get(scope);
  if (!bucket) {
    if (linkCache.size >= MAX_CACHED_SCOPES) {
      const oldest = linkCache.keys().next().value;
      if (oldest !== undefined) linkCache.delete(oldest);
    }
    bucket = new Map();
    linkCache.set(scope, bucket);
  }
  bucket.set(id, entry);
}

function evictCache(scope: string | undefined, id: string) {
  if (!scope) return;
  linkCache.get(scope)?.delete(id);
}

/**
 * Links to private files on screen, by ID. Each is signed once when it first
 * shows, renewed before it ends, and asked for again a minute after a failure.
 * Only the newest answer for a file counts, and a file that is no longer shown
 * is forgotten. `invalidate` asks for a new link when one does not open.
 *
 * Pass a tenant-scoped `cacheKey` (e.g. `${orgId}:${customerId}`) to reuse
 * still-valid links across tab switches and remounts without re-signing.
 */
export function useSignedLinks(
  ids: readonly string[],
  sign: (ids: readonly string[]) => Promise<Signed>,
  cacheKey?: string,
): {
  readonly links: ReadonlyMap<string, string>;
  readonly invalidate: (id: string) => void;
} {
  const uniqueIds = useMemo(() => [...new Set(ids)].sort(), [ids]);
  const wanted = uniqueIds.join("\0");
  const [links, setLinks] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Map<string, Asked>());
  const replaced = useRef(new Map<string, number>());
  const lastToken = useRef(0);
  const live = useRef(false);
  const signLatest = useRef(sign);
  const cacheKeyRef = useRef(cacheKey);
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
    cacheKeyRef.current = cacheKey;
  });

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // Derive visible links from state + cross-mount cache without effect setState.
  const visibleLinks = useMemo(() => {
    const shownList = wanted ? wanted.split("\0") : [];
    if (shownList.length === 0) return new Map<string, string>();
    const next = new Map<string, string>();
    for (const id of shownList) {
      const url = links.get(id) ?? cachedUrl(cacheKey, id);
      if (url !== undefined) next.set(id, url);
    }
    return next;
  }, [links, wanted, cacheKey]);

  useEffect(() => {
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

    if (shownList.length === 0) {
      scheduleNext();
      return;
    }

    // Seed `asked` from cross-mount cache so valid cached entries aren't re-signed.
    const cached = readCache(cacheKey, shownList, now);
    for (const [id, entry] of cached) {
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
    /** The files this answer is still the newest one for. */
    const current = () =>
      live.current ? due.filter((id) => requests.get(id)?.token === token) : [];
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
          for (const id of signed) {
            const url = urls.get(id)!;
            requests.set(id, {
              token,
              at: now,
              due: validUntil,
              failures: 0,
            });
            writeCache(cacheKeyRef.current, id, {
              url,
              at: now,
              due: validUntil,
            });
          }
          setLinks((last) => {
            const next = new Map<string, string>();
            for (const [id, url] of last) {
              if (requests.has(id)) next.set(id, url);
            }
            for (const id of signed) next.set(id, urls.get(id)!);
            return next;
          });
          scheduleNext();
        }
      },
      () => again(current()),
    );
  }, [wanted, round, cacheKey, scheduleNext]);

  const invalidate = useCallback(
    (id: string) => {
      const last = asked.current.get(id);
      const count = replaced.current.get(id) ?? 0;
      const now = Date.now();
      evictCache(cacheKeyRef.current, id);
      // A file that can't be opened at all must not be asked for in a loop: a
      // link that is only just signed waits for the next check.
      if (!last || last.due <= now || count >= MAX_REPLACED) return;
      replaced.current.set(id, count + 1);
      const readyAt = Math.max(now, last.at + CHECK_MS);
      asked.current.set(id, { ...last, due: readyAt, failures: 0 });
      if (now - last.at >= CHECK_MS) setRound((rounds) => rounds + 1);
      else scheduleNext();
    },
    [scheduleNext],
  );
  return { links: visibleLinks, invalidate };
}
