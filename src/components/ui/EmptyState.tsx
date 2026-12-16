import type { ReactNode } from "react";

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
  const hasAction = action !== undefined && action !== null && action !== false;
  const hasIcon = icon !== undefined && icon !== null && icon !== false;
  return (
    <Empty
      role={announce ? "status" : undefined}
      className={
        compact
          ? "items-start justify-start gap-1 rounded-none border-0 px-0 py-2 text-start text-wrap"
          : hasAction
            ? "gap-2.5 border border-dashed border-border-strong bg-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:text-start sm:text-wrap"
            : "gap-2 border border-dashed border-border-strong bg-surface px-4 py-5"
      }
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <EmptyHeader
        className={
          compact
            ? "max-w-none items-start gap-0.5"
            : hasAction
              ? hasIcon
                ? "max-w-none min-w-0 flex-1 items-center gap-1 sm:flex-row sm:items-center sm:gap-3"
                : "max-w-none min-w-0 flex-1 items-center gap-1 sm:items-start"
              : "gap-1"
        }
      >
        {hasIcon ? (
          <div className="shrink-0 text-muted" aria-hidden="true">
            {icon}
          </div>
        ) : null}
        {hasAction && hasIcon && !compact ? (
          <div className="flex min-w-0 flex-1 flex-col items-center gap-1 sm:items-start">
            <EmptyTitle className="w-full font-semibold break-words text-text">
              {title}
            </EmptyTitle>
            {body === undefined ? null : (
              <EmptyDescription className="w-full leading-relaxed break-words text-muted">
                {body}
              </EmptyDescription>
            )}
          </div>
        ) : (
          <>
            <EmptyTitle className="font-semibold break-words text-text">
              {title}
            </EmptyTitle>
            {body === undefined ? null : (
              <EmptyDescription className="leading-relaxed break-words text-muted">
                {body}
              </EmptyDescription>
            )}
          </>
        )}
      </EmptyHeader>
      {hasAction ? (
        <EmptyContent
          className={
            compact
              ? "w-auto items-start"
              : "w-auto shrink-0 items-center sm:items-end"
          }
        >
          {action}
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
