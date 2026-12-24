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
    const page = here.current?.parentElement;
    const problems = page?.querySelectorAll('[role="alert"]');
    // A refusal without a field of its own is said at the end of the page.
    const last = failure && !failure.field;
    const problem = problems?.[last ? problems.length - 1 : 0];
    if (!problem) return;
    let whole = problem;
    while (whole.parentElement && whole.parentElement !== page)
      whole = whole.parentElement;
    // First all of it, with its field or its button. That can be taller than
    // the page, so then the words. "nearest" leaves the rest of the app still.
    for (const one of [whole, problem])
      one.scrollIntoView?.({ block: "nearest" });
  }, [tries, failure]);
  return <span ref={here} hidden />;
}
