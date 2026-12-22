"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** One recorded time (clock-in/out) shown as a prominent receipt cell. */
export function HrTimeCell({
  label,
  value,
  hint,
  recorded,
  testId,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: ReactNode;
  readonly recorded: boolean;
  readonly testId?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border p-3 sm:p-4",
        recorded
          ? "border-success/40 bg-success-surface"
          : "border-dashed border-border-strong bg-raised",
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "font-mono text-3xl leading-10 font-semibold tabular-nums sm:text-4xl sm:leading-[3rem]",
          recorded ? "text-text" : "text-muted",
        )}
      >
        {value}
      </p>
      {hint === undefined ? null : <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}
