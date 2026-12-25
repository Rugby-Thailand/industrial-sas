"use client";

import type { ReactNode } from "react";
import { useTradeWords } from "./useTradeWords";
import { useWords } from "./useWords";

/** What went wrong with the time, at the start of a line of facts. */
export function Late({ children }: { readonly children: ReactNode }) {
  return <span className="font-semibold text-warning">{children}</span>;
}

/** The day something is planned for, or how late it is by now. */
export function DueDay({
  day,
  late,
}: {
  readonly day: string;
  readonly late: boolean;
}) {
  const words = useWords();
  const trade = useTradeWords();
  return late ? <Late>{trade.late(day)}</Late> : words.day(day);
}
