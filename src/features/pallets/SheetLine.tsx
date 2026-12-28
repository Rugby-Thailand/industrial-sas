"use client";

import type { ReactNode } from "react";

/**
 * One value of a read sheet that the app is sure of: the word, then the value.
 * A tap on it opens its field.
 */
export function SheetLine({
  label,
  children,
  onOpen,
}: {
  readonly label: string;
  readonly children: ReactNode;
  /** Left out where nothing can be changed. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const body = (
    <>
      <span className="w-24 shrink-0 text-sm text-muted">{label}</span>
      <span className="min-w-0 flex-1 font-semibold wrap-anywhere">
        {children}
      </span>
    </>
  );
  const row =
    "flex min-h-11 w-full items-center gap-3 border-b border-border py-1.5 text-left";
  return onOpen ? (
    <button
      type="button"
      className={`${row} cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring`}
      onClick={onOpen}
    >
      {body}
    </button>
  ) : (
    <p className={row}>{body}</p>
  );
}
