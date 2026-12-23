"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A signed link works for at least an hour; ask again before that. */
const RENEW_MS = 50 * 60_000;
const CHECK_MS = 60_000;
/** New links for a file that will not open, before giving up on it. */
const MAX_REPLACED = 3;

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
}

/**
 * Links to private files on screen, by ID. Each is signed once when it first
 * shows, renewed before it ends, and asked for again a minute after a failure.
 * Only the newest answer for a file counts, and a file that is no longer shown
 * is forgotten. `invalidate` asks for a new link when one does not open.
 */
export function useSignedLinks(
  ids: readonly string[],
  sign: (ids: readonly string[]) => Promise<Signed>,
): {
  readonly links: ReadonlyMap<string, string>;
  readonly invalidate: (id: string) => void;
} {
  const [links, setLinks] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Map<string, Asked>());
  const replaced = useRef(new Map<string, number>());
  const lastToken = useRef(0);
  const live = useRef(false);
  const signLatest = useRef(sign);
  const [round, setRound] = useState(0);
  const wanted = JSON.stringify(ids);
  if ([...links.keys()].some((id) => !ids.includes(id)))
    setLinks(new Map([...links].filter(([id]) => ids.includes(id))));
  useEffect(() => {
    signLatest.current = sign;
  });
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setRound((count) => count + 1), CHECK_MS);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const now = Date.now();
    const shown = new Set(JSON.parse(wanted) as string[]);
    const requests = asked.current;
    for (const id of requests.keys())
      if (!shown.has(id)) {
        requests.delete(id);
        replaced.current.delete(id);
      }
    const due = [...shown].filter((id) => (requests.get(id)?.due ?? 0) <= now);
    if (due.length === 0) return;
    const token = (lastToken.current += 1);
    for (const id of due)
      requests.set(id, { token, at: now, due: now + RENEW_MS });
    /** The files this answer is still the newest one for. */
    const current = () =>
      live.current ? due.filter((id) => requests.get(id)?.token === token) : [];
    const again = (missing: readonly string[]) => {
      for (const id of missing)
        requests.set(id, { token, at: now, due: Date.now() });
    };
    signLatest.current(due).then(
      (outcome) => {
        const waiting = current();
        if (!outcome.ok) return again(waiting);
        const urls = new Map(
          outcome.value.map(({ documentId, url }) => [documentId, url]),
        );
        again(waiting.filter((id) => !urls.has(id)));
        const signed = waiting.filter((id) => urls.has(id));
        if (signed.length)
          setLinks(
            (last) =>
              new Map([
                ...last,
                ...signed.map((id) => [id, urls.get(id)!] as const),
              ]),
          );
      },
      () => again(current()),
    );
  }, [wanted, round]);
  const invalidate = useCallback((id: string) => {
    const last = asked.current.get(id);
    const count = replaced.current.get(id) ?? 0;
    const now = Date.now();
    // A file that can't be opened at all must not be asked for in a loop: a
    // link that is only just signed waits for the next check.
    if (!last || last.due <= now || count >= MAX_REPLACED) return;
    replaced.current.set(id, count + 1);
    asked.current.set(id, { ...last, due: now });
    if (now - last.at >= CHECK_MS) setRound((rounds) => rounds + 1);
  }, []);
  return { links, invalidate };
}
