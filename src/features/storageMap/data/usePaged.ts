"use client";

import type { FunctionReference } from "convex/server";
import { useMemo, useState } from "react";
import { useQueries } from "@/lib/convex/react";

interface Page<Item> {
  readonly items: readonly Item[];
  readonly cursor: string | null;
}
type PagedQuery = FunctionReference<"query">;
type ItemOf<Query extends PagedQuery> = Query["_returnType"] extends {
  readonly value: infer Value;
}
  ? Value extends Page<infer Item>
    ? Item
    : never
  : never;
type Answer =
  | { readonly ok: true; readonly value: Page<unknown> | null }
  | { readonly ok: false; readonly requestId?: string }
  | Error
  | undefined;

export interface Paged<Item> {
  readonly items: readonly Item[];
  readonly loading: boolean;
  /** The request of a refusal, for `LedgerPanelStatus`. */
  readonly denied?: string | undefined;
  /** Asks for the next page; undefined when everything is here. */
  readonly more?: (() => void) | undefined;
}

/**
 * A list that is read page after page and stays live. Other arguments start
 * it anew. "skip" waits.
 */
export function usePaged<Query extends PagedQuery>(
  query: Query,
  args: Omit<Query["_args"], "cursor" | "limit"> | "skip",
  limit = 50,
): Paged<ItemOf<Query>> {
  const key = JSON.stringify(args);
  const [open, setOpen] = useState<{
    readonly key: string;
    /** The first page has no cursor. */
    readonly cursors: readonly string[];
  }>({ key, cursors: [] });
  const cursors = open.key === key ? open.cursors : NONE;
  const requests = useMemo(() => {
    if (key === '"skip"') return {};
    const wanted = JSON.parse(key) as Record<string, string>;
    return Object.fromEntries(
      [undefined, ...cursors].map((cursor, i) => [
        String(i),
        {
          query,
          args: { ...wanted, limit, ...(cursor ? { cursor } : {}) },
        },
      ]),
    );
  }, [query, key, cursors, limit]);
  const answers = useQueries(requests) as Record<string, Answer>;
  return useMemo(() => {
    const pages = Object.keys(requests).map((id) => answers[id]);
    const failed = pages.find((page) => page instanceof Error);
    if (failed) throw failed;
    const refused = pages.find((page) => page && "ok" in page && !page.ok);
    const last = pages.at(-1);
    const cursor = last && "ok" in last && last.ok ? last.value?.cursor : null;
    return {
      items: pages.flatMap((page) =>
        page && "ok" in page && page.ok ? (page.value?.items ?? []) : [],
      ) as ItemOf<Query>[],
      loading: pages.some((page) => page === undefined),
      denied: refused && "requestId" in refused ? refused.requestId : undefined,
      more: cursor
        ? () => setOpen({ key, cursors: [...cursors, cursor] })
        : undefined,
    };
  }, [answers, requests, key, cursors]);
}
const NONE: readonly string[] = [];
