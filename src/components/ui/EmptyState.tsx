import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

export function EmptyState({
  icon,
  title,
  body,
  action,
  testId,
  compact = false,
  announce = true,
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly body?: ReactNode;

  readonly action?: ReactNode;

  readonly testId?: string;
  readonly compact?: boolean;
  readonly announce?: boolean;
}) {
  return (
    <Empty
      role={announce ? "status" : undefined}
      className={
        compact
          ? "items-start justify-start gap-1 rounded-none border-0 px-0 py-2 text-start text-wrap"
          : "min-h-40 border border-dashed border-border-strong bg-surface py-8"
      }
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <EmptyHeader className={compact ? "max-w-none items-start gap-0.5" : ""}>
        {icon === undefined ? null : (
          <div className="text-muted" aria-hidden="true">
            {icon}
          </div>
        )}
        <EmptyTitle
          className={
            compact
              ? "font-semibold text-text"
              : "text-base font-semibold text-text"
          }
        >
          {title}
        </EmptyTitle>
        {body === undefined ? null : (
          <EmptyDescription className="leading-relaxed text-muted">
            {body}
          </EmptyDescription>
        )}
      </EmptyHeader>
      {action === undefined ? null : (
        <EmptyContent className={compact ? "w-auto items-start" : ""}>
          {action}
        </EmptyContent>
      )}
    </Empty>
  );
}

/**
 * An existing list narrowed to zero rows: one short line anchored where the
 * rows would be, and the way back to the full list. First-use emptiness (and
 * any create action, which its own eligibility governs) keeps `EmptyState`.
 * The message is announced; the reset sits outside the live region so it is
 * not re-read on every change.
 */
export function FilteredEmptyState({
  title,
  body,
  resetLabel,
  onReset,
  announce = true,
  testId,
}: {
  readonly title: string;
  readonly body?: string;
  readonly resetLabel: string;
  readonly onReset?: (() => void) | undefined;
  readonly announce?: boolean;
  readonly testId?: string;
}) {
  return (
    <div
      data-slot="filtered-empty"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-y border-border py-2"
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <p
        role={announce ? "status" : undefined}
        className="min-w-0 flex-1 text-sm leading-5 [overflow-wrap:anywhere]"
      >
        <span className="font-semibold text-text">{title}</span>
        {body === undefined ? null : (
          <span className="text-muted"> {body}</span>
        )}
      </p>
      {onReset === undefined ? null : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={onReset}
        >
          {resetLabel}
        </Button>
      )}
    </div>
  );
}
