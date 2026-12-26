"use client";

import { useConvex, type ConvexReactClient } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

/** A list that filters after it reads: a short page is not its end. */
const MAX_PAGES = 3;
/** Coming back to the page within this time does not read it all again. */
const SHARE_MS = 60_000;

export interface PageOf<Item> {
  readonly items: readonly Item[];
  readonly nextCursor: string | null;
}
export interface Found<Item> {
  readonly items: readonly Item[];
  /** Three pages were read and there are others. */
  readonly more: boolean;
}

const answers = new WeakMap<
  ConvexReactClient,
  Map<string, { readonly at: number; readonly found: Promise<unknown> }>
>();

async function readPages<Item>(
  read: (cursor: string | undefined) => Promise<PageOf<Item>>,
): Promise<Found<Item>> {
  const items: Item[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await read(cursor);
    items.push(...answer.items);
    if (answer.nextCursor === null) return { items, more: false };
    cursor = answer.nextCursor;
  }
  return { items, more: true };
}

/**
 * Reads up to three pages once, on opening, and not as a subscription. `key`
 * names the question and who asks it; null asks nothing. `read` throws when it is refused.
 */
export function useReadThrough<Item>(
  key: string | null,
  read: (
    client: ConvexReactClient,
    cursor: string | undefined,
  ) => Promise<PageOf<Item>>,
) {
  const client = useConvex();
  const latest = useRef(read);
  // First, so the reading effect below finds the newest one.
  useEffect(() => {
    latest.current = read;
  });
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    readonly key: string;
    readonly found: Found<Item> | null;
  }>();
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let known = answers.get(client);
    if (!known) answers.set(client, (known = new Map()));
    let entry = known.get(key);
    if (!entry || attempt > 0 || Date.now() - entry.at > SHARE_MS) {
      entry = {
        at: Date.now(),
        found: readPages((cursor) => latest.current(client, cursor)),
      };
      known.set(key, entry);
    }
    entry.found.then(
      (found) => {
        if (live) setState({ key, found: found as Found<Item> });
      },
      () => {
        known.delete(key);
        if (live) setState({ key, found: null });
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, client, key]);
  const own = key !== null && state?.key === key ? state : undefined;
  return {
    found: own?.found ?? undefined,
    loading: key !== null && own === undefined,
    failed: own?.found === null,
    refresh: useCallback(() => {
      setState(undefined);
      setAttempt((value) => value + 1);
    }, []),
  };
}
