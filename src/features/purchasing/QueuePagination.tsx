"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function useQueuePage<T extends string>(initial: T) {
  const [page, setPage] = useState({
    filter: initial,
    cursors: [] as string[],
  });
  return {
    filter: page.filter,
    cursor: page.cursors.at(-1),
    setFilter: (filter: T) => setPage({ filter, cursors: [] }),
    previous: () => setPage((p) => ({ ...p, cursors: p.cursors.slice(0, -1) })),
    next: (cursor: string) =>
      setPage((p) => ({ ...p, cursors: [...p.cursors, cursor] })),
    number: page.cursors.length + 1,
  };
}

export function QueuePagination({
  page,
  nextCursor,
  complete,
}: {
  page: Pick<ReturnType<typeof useQueuePage>, "previous" | "next" | "number">;
  nextCursor: string | undefined;
  complete: boolean;
}) {
  const t = useTranslations("Purchasing.queuePage");
  if (page.number === 1 && complete) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span role="status">
        {t(complete ? "page" : "more", { number: page.number })}
      </span>
      <Button
        type="button"
        variant="outline"
        disabled={page.number === 1}
        onClick={page.previous}
      >
        {t("previous")}
      </Button>
      <Button
        type="button"
        variant="outline"
        disabled={!nextCursor}
        onClick={() => {
          if (nextCursor) page.next(nextCursor);
        }}
      >
        {t("next")}
      </Button>
    </div>
  );
}
