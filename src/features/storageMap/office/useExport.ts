"use client";

import { useEffect, useRef, useState } from "react";
import { downloadCsv, toCsv } from "@/lib/csv";

type Cell = string | number | undefined;
export interface Sheet {
  readonly file: string;
  readonly head: readonly string[];
}
interface Page {
  readonly rows: readonly (readonly Cell[])[];
  readonly cursor: string | null;
}

/**
 * Reads a long list page after page and makes one file of it. Leaving the
 * page stops it. Half a file would look like all of it, so there is none
 * when a page cannot be read.
 */
export function useExport(onSaved: () => void) {
  /** Rows so far, while it runs. */
  const [rows, setRows] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const run = useRef(0);
  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );
  async function start(
    { file, head }: Sheet,
    /** Null: it was refused. */
    read: (cursor: string | undefined) => Promise<Page | null>,
  ) {
    const mine = ++run.current;
    setFailed(false);
    setRows(0);
    const all: (readonly Cell[])[] = [];
    try {
      let cursor: string | undefined;
      do {
        const page = await read(cursor);
        if (mine !== run.current) return;
        if (!page) throw new Error("Refused");
        all.push(...page.rows);
        setRows(all.length);
        // A page can be empty while older ones have rows.
        cursor = page.cursor ?? undefined;
      } while (cursor !== undefined);
      downloadCsv(file, toCsv(head, all));
      onSaved();
    } catch {
      if (mine === run.current) setFailed(true);
    }
    if (mine === run.current) setRows(null);
  }
  return { rows, failed, start };
}
