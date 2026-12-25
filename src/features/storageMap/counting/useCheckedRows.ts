"use client";

import { useEffect, useMemo, useState } from "react";
import type { RefValue } from "@/lib/convex/clientRef";
import type { TenantOutcome } from "@/lib/convex/ledgerState";
import { useQueries } from "@/lib/convex/react";
import { stockImportRefs } from "@/lib/convex/stockApi";
import {
  lotNames,
  lotProblem,
  MAX_IMPORT_ROWS,
  readRows,
  sameGoods,
  type ImportRow,
  type KnownLot,
  type RowProblem,
} from "../../../../convex/model/stock/importRows";
import { useDesk } from "../desk/DeskContext";
import type { ImportLine } from "./importJob";

/** Rows of one table. More take too long to check while somebody waits. */
export const MOST_ROWS = 2_000;
/** Typing goes on; the server is asked when it stops. */
const PAUSE_MS = 400;

type Check = NonNullable<RefValue<typeof stockImportRefs.check>>;
type Item = Check["items"][number];
type Good = Exclude<Item, { readonly problem: unknown }>;
/** A row that can be added, and how it is sent. */
export type CheckedRow = Good & { readonly send: ImportLine };
interface Wrong {
  readonly line: number;
  /** As it is written in the table. */
  readonly product: string;
  readonly problem: RowProblem;
}

const toSend = ({ lot, place, expiresOn, ...row }: ImportRow): ImportLine => ({
  ...row,
  ...(expiresOn ? { expiresOn } : {}),
  ...(lot ? { lot } : {}),
  ...(place ? { place } : {}),
});

/**
 * The server checks each part without the others, so new lots can differ
 * between them. A name that was made up gives way to the next one.
 */
function lotsAgree(
  items: readonly Item[],
  sent: ReadonlyMap<number, ImportRow>,
): readonly Item[] {
  const said = new Map<string, KnownLot>();
  const free = (item: Good) => {
    for (const lot of lotNames(item.lot)) {
      const before = said.get(lot);
      if (!before || sameGoods(before, item)) return lot;
    }
    return item.lot;
  };
  return items.map((item) => {
    if ("problem" in item) return item;
    const lot = sent.get(item.line)?.lot ? item.lot : free(item);
    const before = said.get(lot);
    const problem = before && lotProblem(lot, before, item);
    if (problem) return { line: item.line, problem };
    if (!before) said.set(lot, item);
    return { ...item, lot };
  });
}

/** Reads a pasted table, and asks the server about every row of it. */
export function useCheckedRows(text: string) {
  const { building, warehouseId } = useDesk();
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  const { rows, wrong, count, tooMany } = useMemo(() => {
    const all = readRows(settled);
    const read = all.slice(0, MOST_ROWS);
    return {
      rows: read.flatMap((one) => ("row" in one && one.row ? [one.row] : [])),
      wrong: read.flatMap((one): Wrong[] => (one.problem ? [one] : [])),
      count: read.length,
      tooMany: all.length > read.length,
    };
  }, [settled]);
  const requests = useMemo(
    () =>
      Object.fromEntries(
        Array.from(
          { length: Math.ceil(rows.length / MAX_IMPORT_ROWS) },
          (_, i) => [
            String(i),
            {
              query: stockImportRefs.check,
              args: {
                warehouseId,
                buildingId: building.id,
                rows: rows
                  .slice(i * MAX_IMPORT_ROWS, (i + 1) * MAX_IMPORT_ROWS)
                  .map(toSend),
              },
            },
          ],
        ),
      ),
    [rows, warehouseId, building.id],
  );
  const answers = useQueries(requests) as Record<
    string,
    TenantOutcome<Check | null> | Error | undefined
  >;
  return useMemo(() => {
    const parts = Object.keys(requests).map((key) => answers[key]);
    const failed = parts.find((part) => part instanceof Error);
    if (failed) throw failed;
    const sent = new Map(rows.map((row) => [row.line, row]));
    const items = lotsAgree(
      parts.flatMap((part) =>
        part && "ok" in part && part.ok ? (part.value?.items ?? []) : [],
      ),
      sent,
    );
    const problems = [
      ...wrong,
      ...items.flatMap((item): Wrong[] =>
        "problem" in item
          ? [{ ...item, product: sent.get(item.line)?.product ?? "" }]
          : [],
      ),
    ].sort((a, b) => a.line - b.line);
    const ready = items.flatMap((item): CheckedRow[] => {
      const row = sent.get(item.line);
      if ("problem" in item || !row) return [];
      const { line, lot, expiresOn, place, pieces, pallets } = item;
      return [
        {
          ...item,
          // What was checked is what is added: a spot that is full now would
          // only be refused again.
          send: {
            line,
            product: row.product,
            pieces,
            pallets,
            lot,
            ...(expiresOn ? { expiresOn } : {}),
            ...(place ? { place } : {}),
          },
        },
      ];
    });
    return {
      /** Rows of the table, without the header. */
      rows: count,
      problems,
      ready,
      tooMany,
      checking: settled !== text || parts.some((part) => part === undefined),
      denied: parts.some((part) => part && "ok" in part && !part.ok),
    };
  }, [requests, answers, rows, wrong, count, tooMany, settled, text]);
}
