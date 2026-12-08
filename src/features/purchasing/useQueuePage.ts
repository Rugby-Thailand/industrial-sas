"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

/** Cursor history of one purchasing queue, restarted by a filter change. */
export function useQueuePage<T extends string>(initial: T) {
  const t = useTranslations("Purchasing.queuePage");
  const [page, setPage] = useState({
    filter: initial,
    cursors: [] as string[],
  });
  const number = page.cursors.length + 1;
  const previous = () =>
    setPage((p) => ({ ...p, cursors: p.cursors.slice(0, -1) }));
  const next = (cursor: string) =>
    setPage((p) => ({ ...p, cursors: [...p.cursors, cursor] }));
  return {
    filter: page.filter,
    cursor: page.cursors.at(-1),
    setFilter: (filter: T) => setPage({ filter, cursors: [] }),
    /** `CursorPagination` props for the queue's current answer. */
    paginationProps: (
      nextCursor: string | undefined,
      complete: boolean,
      loading = false,
    ) => ({
      page: number,
      loading,
      canPrevious: number > 1,
      canNext: Boolean(nextCursor),
      onPrevious: previous,
      onNext: () => {
        if (nextCursor) next(nextCursor);
      },
      status: complete ? undefined : t("more", { number }),
      separated: false,
      hideOnSinglePage: true,
    }),
  };
}
