import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TimelineItem {
  readonly id: string;
  readonly title: ReactNode;
  /** When it happened, formatted for the reader, and the same instant. */
  readonly time?: string;
  readonly at?: number;
  /** Who, a reason or a note; line breaks are kept. */
  readonly detail?: ReactNode;
}

/** What happened to a record and when, in the order given. */
export function Timeline({
  items,
  label,
  className,
  testId,
}: {
  readonly items: readonly TimelineItem[];
  readonly label?: string;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <ol
      aria-label={label}
      className={cn("@container pl-4", className)}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {items.map((item) => (
        <li
          key={item.id}
          className="relative grid items-baseline gap-x-3 pb-2.5 text-sm leading-5 not-last:after:absolute not-last:after:top-3 not-last:after:-bottom-1.5 not-last:after:-left-[0.78125rem] not-last:after:w-px not-last:after:bg-border last:pb-0 @md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <span
            aria-hidden="true"
            className="absolute top-1.5 -left-4 z-10 size-2 rounded-full bg-link"
          />
          <div className="font-medium wrap-anywhere text-text">
            {item.title}
          </div>
          {item.time === undefined ? null : (
            <time
              dateTime={
                item.at === undefined
                  ? undefined
                  : new Date(item.at).toISOString()
              }
              className="text-xs text-muted tabular-nums"
            >
              {item.time}
            </time>
          )}
          {item.detail ? (
            <div className="col-span-full text-xs leading-[1.125rem] wrap-anywhere whitespace-pre-line text-muted">
              {item.detail}
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
