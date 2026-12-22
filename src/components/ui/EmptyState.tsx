import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Nothing to show, said in one row: icon, what's missing, and the next step.
 * `compact` drops the frame, for a list already inside a card.
 */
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
    <div
      role={announce ? "status" : undefined}
      data-slot="empty"
      className={cn(
        "flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-start text-sm",
        compact
          ? "py-2"
          : "min-h-14 rounded-lg border border-dashed border-border-strong/60 bg-surface px-3 py-2",
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
        {hasIcon ? (
          <span
            className="shrink-0 text-muted [&_svg]:size-5"
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="leading-5 font-semibold break-words text-text">
            {title}
          </p>
          {body === undefined ? null : (
            <div className="text-xs leading-[1.125rem] break-words text-muted [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-link">
              {body}
            </div>
          )}
        </div>
      </div>
      {hasAction ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
