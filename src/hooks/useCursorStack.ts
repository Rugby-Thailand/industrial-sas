"use client";

import { useState } from "react";

/**
 * Cursor history of one fixed-size list held in component state (not in the
 * URL; see `useCursorPagination` for that). `controls` returns
 * `CursorPagination` props for the current answer; the pager hides on a
 * single complete page but stays while a requested page loads.
 */
export function useCursorStack(resetKey?: string) {
  // null until the first page change or reset; resets automatically when resetKey changes.
  const [state, setState] = useState<{
    readonly key: string | undefined;
    readonly stack: readonly string[] | null;
  }>({ key: resetKey, stack: null });
  const stack = state.key === resetKey ? state.stack : null;
  const cursors = stack ?? [];
  return {
    cursor: cursors.at(-1),
    navigated: stack !== null,
    reset: () => setState({ key: resetKey, stack: [] }),
    controls: (
      continueCursor: string | null | undefined,
      loading: boolean,
    ) => ({
      page: cursors.length + 1,
      loading,
      canPrevious: cursors.length > 0,
      canNext: Boolean(continueCursor),
      onPrevious: () =>
        setState((current) => ({
          key: resetKey,
          stack: (current.key === resetKey ? (current.stack ?? []) : []).slice(
            0,
            -1,
          ),
        })),
      onNext: () => {
        if (continueCursor)
          setState((current) => ({
            key: resetKey,
            stack: [
              ...(current.key === resetKey ? (current.stack ?? []) : []),
              continueCursor,
            ],
          }));
      },
      separated: false,
      hideOnSinglePage: true,
    }),
  };
}
