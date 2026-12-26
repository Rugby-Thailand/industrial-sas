import type { ReactNode } from "react";

import { keepWords } from "./keepWords";

/**
 * Asks once, in the page, before something that is hard to take back: the
 * question, a way out and the action. The question keeps its own line where
 * the buttons need the room.
 */
export function InlineAsk({
  question,
  children,
}: {
  readonly question: string;
  /** Cancel, then the action. */
  readonly children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={question}
      className="flex flex-wrap items-center justify-end gap-2"
    >
      <p className="min-w-0 flex-[1_1_16rem] text-sm leading-6 font-medium text-text">
        {keepWords(question)}
      </p>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}
