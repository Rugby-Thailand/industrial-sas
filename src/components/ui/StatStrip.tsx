import { ChevronRight, type LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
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
  readonly icon?: LucideIcon;
  /** Opens the records behind the figure; the whole cell is the button. */
  readonly onOpen?: () => void;
}

/**
 * A few headline figures in one bordered row. It wraps by the width it has,
 * so it also fits a narrow card on a desktop.
 */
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
    <div className={cn("@container min-w-0", className)}>
      <dl
        aria-label={label}
        // One-pixel gaps over the border colour draw the dividers, so a
        // wrapped row keeps them.
        className="flex flex-wrap gap-px overflow-hidden rounded-lg border border-border bg-border"
        {...(testId === undefined ? {} : { "data-testid": testId })}
      >
        {items.map((item) => (
          <StatCell
            key={item.id ?? item.label}
            item={item}
            className={cn(
              // Three share one row on a phone, close enough to keep a unit
              // beside its figure; four sit two by two there, not three and
              // one.
              items.length === 3 && "@max-sm:basis-1/4 @max-sm:px-2",
              items.length === 4 && "@max-md:basis-2/5",
            )}
          />
        ))}
      </dl>
    </div>
  );
}

function StatCell({
  item: { label, value, tone, hint, icon: Icon, onOpen },
  className,
}: {
  readonly item: Stat;
  readonly className: string;
}) {
  const id = useId();
  return (
    <div
      className={cn(
        // A label may take two lines; the figures still line up.
        "relative flex min-w-0 flex-[1_1_6.5rem] flex-col justify-between bg-surface px-3 py-2 dense:py-1.5",
        onOpen && "min-h-touch transition-colors hover:bg-raised",
        className,
      )}
    >
      <dt className="flex min-w-0 items-start gap-1.5 text-xs leading-4 text-muted">
        {Icon === undefined ? null : (
          <Icon aria-hidden="true" className="size-4 shrink-0" />
        )}
        {onOpen === undefined ? (
          <span className="min-w-0 break-words">{label}</span>
        ) : (
          // Named by its label and figure; its area covers the whole cell.
          <button
            type="button"
            onClick={onOpen}
            aria-labelledby={`${id}-label ${id}-value`}
            className="min-w-0 cursor-pointer text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          >
            <span id={`${id}-label`} className="break-words">
              {label}
            </span>
            {/* Beside the figure, so the label keeps the cell's width. */}
            <ChevronRight
              aria-hidden="true"
              className="absolute right-2 bottom-3 size-4 dense:bottom-2.5"
            />
          </button>
        )}
      </dt>
      <dd
        {...(onOpen === undefined ? {} : { id: `${id}-value` })}
        className={cn(
          "text-lg leading-6 font-semibold tabular-nums",
          // Room for the chevron beside a wide figure.
          onOpen && "pr-5",
          tone === undefined || tone === "neutral"
            ? "text-text"
            : STATUS_TONES[tone].ink,
        )}
      >
        {value}
        {hint === undefined ? null : (
          <>
            {" "}
            <span className="ml-0.5 text-xs font-normal text-muted">
              {hint}
            </span>
          </>
        )}
      </dd>
    </div>
  );
}
