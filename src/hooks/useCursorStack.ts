"use client";

import { useState } from "react";

/**
 * Cursor history of one fixed-size list held in component state (not in the
 * URL; see `useCursorPagination` for that). `controls` returns
 * `CursorPagination` props for the current answer; the pager hides on a
 * single complete page but stays while a requested page loads.
 */
export function useCursorStack() {
  // null until the first page change or reset.
  const [stack, setStack] = useState<readonly string[] | null>(null);
  const cursors = stack ?? [];
  return {
    cursor: cursors.at(-1),
    navigated: stack !== null,
    reset: () => setStack([]),
    controls: (
      continueCursor: string | null | undefined,
      loading: boolean,
    ) => ({
      page: cursors.length + 1,
      loading,
      canPrevious: cursors.length > 0,
      canNext: Boolean(continueCursor),
      onPrevious: () => setStack((current) => (current ?? []).slice(0, -1)),
      onNext: () => {
        if (continueCursor)
          setStack((current) => [...(current ?? []), continueCursor]);
      },
      separated: false,
      hideOnSinglePage: true,
    }),
  };
}
