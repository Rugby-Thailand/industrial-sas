"use client";

import { useEffect, useRef } from "react";
import type { StockFailure } from "../data/useStockCommand";

/**
 * The buttons of a page stay in view while its fields scroll. After a press
 * this brings what is missing or refused into view.
 */
export function ShowProblem({
  tries = 0,
  failure,
}: {
  /** How often somebody pressed the button that finishes the page. */
  readonly tries?: number;
  readonly failure: StockFailure | undefined;
}) {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!tries && !failure) return;
    const problems = here.current
      ?.closest("[data-desk-panel]")
      ?.querySelectorAll('[role="alert"]');
    // A refusal without a field of its own is said at the end of the page.
    const last = failure && !failure.field;
    problems?.[last ? problems.length - 1 : 0]?.scrollIntoView?.({
      block: "nearest",
    });
  }, [tries, failure]);
  return <span ref={here} hidden />;
}
