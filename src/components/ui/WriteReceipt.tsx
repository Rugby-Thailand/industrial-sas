"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

import { Notice } from "./Notice";

/**
 * One write's outcome, already translated by its caller. This is presentation
 * only: the caller keeps the command owner, its exact request ID and intent,
 * retries, persistence and Back completion, and passes any retry as `action`.
 */
export type WriteReceiptView = {
  readonly kind:
    "pending" | "saved" | "recovered" | "refused" | "denied" | "uncertain";
  readonly title: string;
  readonly body?: string;
  readonly action?: ReactNode;
  readonly testId?: string;
};

const PRESENTATION = {
  pending: { tone: "pending", role: "status", layout: "inline" },
  saved: { tone: "success", role: "status", layout: "inline" },
  recovered: { tone: "neutral", role: "status", layout: undefined },
  refused: { tone: "danger", role: "alert", layout: undefined },
  denied: { tone: "danger", role: "alert", layout: undefined },
  uncertain: { tone: "warning", role: "alert", layout: undefined },
} as const;

/** Shared pending/saved/refused/denied/uncertain receipt for a caller-owned write. */
export function WriteReceipt({
  view,
}: {
  readonly view: WriteReceiptView | null;
}) {
  const region = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const kind = view?.kind;
  // A retry inside the receipt unmounts when its outcome changes. Keep focus
  // in the receipt instead of dropping it to the document body.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      focused.current &&
      (active === null || active === document.body) &&
      region.current
    )
      region.current.focus();
    focused.current = region.current?.contains(document.activeElement) ?? false;
  }, [kind]);
  if (!view) return null;
  const { tone, role, layout } = PRESENTATION[view.kind];
  return (
    <div
      ref={region}
      tabIndex={-1}
      data-write-receipt=""
      className="outline-none"
      onFocus={() => {
        focused.current = true;
      }}
      // Removing a focused retry reports no new target; moving on does.
      onBlur={(event) => {
        const next = event.relatedTarget;
        focused.current =
          next === null || event.currentTarget.contains(next as Node);
      }}
    >
      <Notice
        tone={tone}
        role={role}
        title={view.title}
        {...(layout ? { layout } : {})}
        {...(view.body ? { body: view.body } : {})}
        {...(view.action ? { action: view.action } : {})}
        {...(view.testId ? { testId: view.testId } : {})}
      />
    </div>
  );
}
