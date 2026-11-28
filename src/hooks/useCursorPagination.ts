"use client";
import { updateHistoryMetadata } from "@/lib/browser/history";
import { preferences } from "@/lib/browser/storage";
import { useMediaQuery } from "@/hooks/useMediaQuery";

import { useEffect, useState } from "react";

export type PageSize = 20 | 50 | 100;
const PAGE_SIZES: readonly PageSize[] = [20, 50, 100];
const DEFAULT_PAGE_SIZE: PageSize = 20;

/**
 * A remembered page size is a per-list, per-viewport-class convenience: a
 * phone and a wide screen keep their own choice. Only a supported size is
 * honored, so a stale or foreign value falls back to the default.
 */
const WIDE_VIEWPORT = "(min-width: 768px)";
function sizePreferenceKey(list: string) {
  return `yongkit.pageSize.v1:${list}`;
}
function rememberedSize(list: string | undefined): PageSize {
  if (list === undefined || typeof window === "undefined")
    return DEFAULT_PAGE_SIZE;
  return preferences.read(
    sizePreferenceKey(list),
    (value) =>
      PAGE_SIZES.includes(value as PageSize)
        ? (value as PageSize)
        : DEFAULT_PAGE_SIZE,
    DEFAULT_PAGE_SIZE,
  );
}
type Position = {
  criteria: string;
  size: PageSize;
  cursors: (string | null)[];
  index: number;
  offset: number;
};
const positions = new Map<string, Position>();
const MAX_SCOPES = 24;
const MAX_HISTORY = 500;
const initial = (criteria: string, size: PageSize = 20): Position => ({
  criteria,
  size,
  cursors: [null],
  index: 0,
  offset: 0,
});
function validPosition(value: unknown): value is Position {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<Position>;
  return (
    typeof state.criteria === "string" &&
    [20, 50, 100].includes(state.size ?? 0) &&
    Array.isArray(state.cursors) &&
    state.cursors.length > 0 &&
    state.cursors.length <= MAX_HISTORY &&
    state.cursors.every(
      (cursor) => cursor === null || typeof cursor === "string",
    ) &&
    Number.isSafeInteger(state.index) &&
    (state.index ?? -1) >= 0 &&
    (state.index ?? -1) < state.cursors.length &&
    Number.isSafeInteger(state.offset) &&
    (state.offset ?? -1) >= 0
  );
}
type SavedPosition = { scope: string; value: Position };
function historyPositions(state: unknown): SavedPosition[] {
  if (!state || typeof state !== "object") return [];
  const metadata = state as Record<string, unknown>;
  const entries = Array.isArray(metadata.cataloguePaginationScopes)
    ? metadata.cataloguePaginationScopes
    : [metadata.cataloguePagination];
  return entries
    .filter((entry): entry is SavedPosition => {
      if (!entry || typeof entry !== "object") return false;
      return typeof entry.scope === "string" && validPosition(entry.value);
    })
    .slice(-MAX_SCOPES);
}
function historyPosition(scope: string) {
  return typeof window === "undefined"
    ? undefined
    : historyPositions(window.history.state)
        .reverse()
        .find((entry) => entry.scope === scope)?.value;
}
function remembered(scope: string, criteria: string, size: PageSize) {
  const saved = historyPosition(scope) ?? positions.get(scope);
  return validPosition(saved) && saved.criteria === criteria
    ? saved
    : initial(criteria, size);
}
function savePosition(scope: string, next: Position) {
  positions.delete(scope);
  positions.set(scope, next);
  while (positions.size > MAX_SCOPES)
    positions.delete(positions.keys().next().value!);
  updateHistoryMetadata((state) => {
    state.cataloguePaginationScopes = [
      ...historyPositions(state).filter((entry) => entry.scope !== scope),
      { scope, value: next },
    ].slice(-MAX_SCOPES);
    // Retain the last-used slot for browser entries created by older clients.
    state.cataloguePagination = { scope, value: next };
  });
}

/** Bounded cursor history only: records always come from the authorized live query. */
export function useCursorPagination({
  scope: requestedScope,
  criteria,
  rememberSizeAs,
}: {
  scope: string;
  criteria: unknown;
  /**
   * Opt-in: a stable list identity including the member's scope (never a
   * record ID). The chosen size is kept for this list on this viewport class;
   * cursors are never stored there.
   */
  rememberSizeAs?: string;
}) {
  // Opt-in lists keep their size, cursor history and cached position per
  // viewport class, so a phone and a wide window never adopt each other's.
  const wide = useMediaQuery(WIDE_VIEWPORT);
  const viewport = wide ? "wide" : "compact";
  const sizeList =
    rememberSizeAs === undefined ? undefined : `${rememberSizeAs}:${viewport}`;
  const scope =
    rememberSizeAs === undefined
      ? requestedScope
      : `${requestedScope}#${viewport}`;
  const fingerprint = JSON.stringify(criteria);
  const [stored, setStored] = useState(() => ({
    scope,
    value: remembered(scope, fingerprint, rememberedSize(sizeList)),
  }));
  let value = stored.value;
  if (stored.scope !== scope || value.criteria !== fingerprint) {
    const history = historyPosition(scope);
    value =
      history?.criteria === fingerprint
        ? history
        : initial(
            fingerprint,
            stored.scope === scope ? value.size : rememberedSize(sizeList),
          );
    setStored({ scope, value });
  }
  useEffect(() => {
    const restore = () => {
      const history = historyPosition(scope);
      // The URL owner may publish restored criteria after this listener. Leave
      // that entry intact until render can adopt its matching position.
      if (history && history.criteria !== fingerprint) return;
      setStored({
        scope,
        value: remembered(scope, fingerprint, rememberedSize(sizeList)),
      });
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [scope, fingerprint, sizeList]);
  // Replace copied criteria for this scope, even for an unpaged filter choice,
  // without adding untouched pagers mounted by an editor to its history entry.
  useEffect(() => {
    const history = historyPosition(scope);
    if (history && history.criteria !== value.criteria)
      savePosition(scope, value);
  }, [scope, value]);
  function save(next: Position) {
    setStored({ scope, value: next });
    savePosition(scope, next);
  }
  return {
    page: value.offset + value.index + 1,
    pageSize: value.size,
    cursor: value.cursors[value.index] ?? null,
    canPrevious: value.index > 0,
    historyTruncated: value.offset > 0 && value.index === 0,
    previous: () => {
      if (value.index > 0) save({ ...value, index: value.index - 1 });
    },
    next: (cursor: string) => {
      if (!cursor) return;
      const cursors = [...value.cursors.slice(0, value.index + 1), cursor];
      const trim = Math.max(0, cursors.length - MAX_HISTORY);
      save({
        ...value,
        cursors: cursors.slice(trim),
        index: cursors.length - trim - 1,
        offset: value.offset + trim,
      });
    },
    reset: () => save(initial(fingerprint, value.size)),
    setPageSize: (size: PageSize) => {
      if (sizeList !== undefined)
        preferences.write(sizePreferenceKey(sizeList), size);
      save(initial(fingerprint, size));
    },
  };
}

export function clearCursorPositions() {
  positions.clear();
  if (
    typeof window !== "undefined" &&
    (window.history.state?.cataloguePagination ||
      window.history.state?.cataloguePaginationScopes)
  ) {
    updateHistoryMetadata((state) => {
      delete state.cataloguePagination;
      delete state.cataloguePaginationScopes;
    });
  }
}
