import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { STATUS_TONES, type StatusTone } from "./statusTones";

export interface Stat {
  /** Stable key; defaults to the label. */
  readonly id?: string;
  readonly label: string;
  readonly value: ReactNode;
  /** Colours the figure only; the label says what it means. */
  readonly tone?: StatusTone | undefined;
  /** A unit, share or comparison beside the figure. */
  readonly hint?: ReactNode;
}

/** A few headline figures in one bordered row; wraps to more rows on phones. */
export function StatStrip({
  items,
  label,
  className,
  testId,
}: {
  readonly items: readonly Stat[];
  readonly label: string;
  readonly className?: string;
  readonly testId?: string;
}) {
  return (
    <dl
      aria-label={label}
      className={cn(
        // One-pixel gaps over the border colour draw the dividers, so a
        // wrapped row keeps them.
        "flex flex-wrap gap-px overflow-hidden rounded-lg border border-border bg-border",
        className,
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {items.map((item) => (
        <div
          key={item.id ?? item.label}
          className={cn(
            "min-w-0 flex-[1_1_6.5rem] bg-surface px-3 py-2 dense:py-1.5",
            // Four sit two by two on a phone, not three and one.
            items.length === 4 && "max-sm:basis-2/5",
          )}
        >
          <dt className="truncate text-xs leading-4 text-muted">
            {item.label}
          </dt>
          <dd
            className={cn(
              "text-lg leading-6 font-semibold tabular-nums",
              item.tone === undefined || item.tone === "neutral"
                ? "text-text"
                : STATUS_TONES[item.tone].ink,
            )}
          >
            {item.value}
            {item.hint === undefined ? null : (
              <span className="ml-1 text-xs font-normal text-muted">
                {item.hint}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
