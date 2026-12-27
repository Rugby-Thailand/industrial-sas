"use client";

import { useMemo, useState } from "react";
import { useQueries } from "@/lib/convex/react";
import { stockBoardRefs } from "@/lib/convex/stockApi";
import type { BoardProduct } from "../../../convex/model/stock/board";

type Answers = Record<
  string,
  (typeof stockBoardRefs.products)["_returnType"] | Error | undefined
>;

/** An answer that is here and allowed; a failed part throws to the page. */
export function valueOf<T>(
  answer:
    { readonly ok: boolean; readonly value?: T } | Error | undefined | null,
): T | undefined {
  if (answer instanceof Error) throw answer;
  return answer?.ok ? answer.value : undefined;
}

/** The warehouse's products, one large part after another. */
export function useProducts(warehouseId: string) {
  const [open, setOpen] = useState<{
    readonly warehouseId: string;
    /** Where the parts after the first one start. */
    readonly starts: readonly number[];
  }>({ warehouseId, starts: [] });
  const starts = open.warehouseId === warehouseId ? open.starts : NONE;
  const requests = useMemo(
    () =>
      Object.fromEntries(
        [undefined, ...starts].map((from, i) => [
          String(i),
          {
            query: stockBoardRefs.products,
            args: { warehouseId, ...(from === undefined ? {} : { from }) },
          },
        ]),
      ),
    [warehouseId, starts],
  );
  const answers: Answers = useQueries(requests);
  const pages = useSameItems(
    Object.keys(requests).map((key) => valueOf(answers[key])),
  );
  const next = pages.at(-1)?.next ?? null;
  // The next part is asked for as soon as this one says where it starts.
  if (next !== null && !starts.includes(next))
    setOpen({ warehouseId, starts: [...starts, next] });
  const products = useMemo(
    () =>
      new Map<string, BoardProduct>(
        pages
          .flatMap((page) => page?.products ?? [])
          .map((product) => [product.id, product]),
      ),
    [pages],
  );
  const no = Object.values(answers).find(
    (answer) => answer && !(answer instanceof Error) && !answer.ok,
  );
  return {
    products,
    loading: next !== null || pages.some((page) => page === undefined),
    /** The request of a part that was not allowed: it never loads. */
    denied: no && !(no instanceof Error) && !no.ok ? no.requestId : undefined,
  };
}
const NONE: readonly number[] = [];

/** The same array as before while its items are the same. */
export function useSameItems<T>(items: readonly T[]): readonly T[] {
  const [kept, setKept] = useState(items);
  if (
    kept !== items &&
    (kept.length !== items.length || items.some((item, i) => item !== kept[i]))
  ) {
    setKept(items);
    return items;
  }
  return kept;
}
