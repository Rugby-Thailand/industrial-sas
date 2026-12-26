import { cn } from "@/lib/utils";

import {
  hourName,
  share,
  type LineAxis,
  type LineMark,
  type MarkKind,
} from "./dayLine";

/** Each mark has a pattern of its own, so colour is never the only sign. */
const LOOK: Readonly<Record<MarkKind, string>> = {
  SHIFT:
    "bg-data-track inset-ring inset-ring-data-1/60 forced-colors:border forced-colors:border-[CanvasText]",
  WORKED: "bg-data-1 forced-colors:bg-[CanvasText]",
  LATE: "bg-warning forced-colors:bg-[Highlight]",
  MISSING:
    "border-l-3 border-data-1 bg-[repeating-linear-gradient(90deg,var(--token-warning)_0_4px,transparent_4px_8px)] forced-colors:border forced-colors:border-dotted forced-colors:border-[CanvasText]",
  ADDED:
    "bg-[repeating-linear-gradient(135deg,var(--token-data-1)_0_3px,transparent_3px_6px)] inset-ring inset-ring-data-1/60 forced-colors:border forced-colors:border-dashed forced-colors:border-[CanvasText]",
  LEAVE:
    "bg-[repeating-linear-gradient(135deg,var(--token-pending)_0_2px,transparent_2px_6px)] forced-colors:border forced-colors:border-dashed forced-colors:border-[CanvasText]",
  NOBODY:
    "border-[1.5px] border-dashed border-danger forced-colors:border-[CanvasText]",
};

/**
 * One day on a line: the shift, the time worked, lateness, what is missing
 * and now. `label` is the whole picture in words.
 */
export function TimeBar({
  marks,
  axis,
  now = null,
  label,
  className,
}: {
  readonly marks: readonly LineMark[];
  readonly axis: LineAxis;
  /** Minutes from the day's midnight; drawn only inside the axis. */
  readonly now?: number | null;
  readonly label: string;
  readonly className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "relative block h-5 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-border",
        className,
      )}
    >
      {marks.map((mark) => {
        const left = share(axis, mark.from);
        return (
          <span
            key={`${mark.kind}:${mark.from}`}
            data-mark={mark.kind}
            className={cn(
              "absolute top-1/2 h-3 min-w-1 -translate-y-1/2 rounded-[4px]",
              LOOK[mark.kind],
            )}
            style={{
              left: `${left}%`,
              width: `${share(axis, mark.to) - left}%`,
            }}
          />
        );
      })}
      {now !== null && now >= axis.from && now <= axis.to ? (
        <span
          data-mark="NOW"
          className="absolute inset-y-0 w-[1.5px] bg-muted forced-colors:bg-[CanvasText]"
          style={{ left: `${share(axis, now)}%` }}
        />
      ) : null}
    </span>
  );
}

/** The hours above a column of bars. */
export function TimeAxis({
  axis,
  className,
}: {
  readonly axis: LineAxis;
  readonly className?: string;
}) {
  const last = axis.ticks.length - 1;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block h-4 text-[0.6875rem] leading-4 text-muted tabular-nums",
        className,
      )}
    >
      {axis.ticks.map((tick, index) => (
        <span
          key={tick}
          className={cn(
            "absolute",
            index === 0
              ? ""
              : index === last && tick === axis.to
                ? "-translate-x-full"
                : "-translate-x-1/2",
          )}
          style={{ left: `${share(axis, tick)}%` }}
        >
          {hourName(tick)}
        </span>
      ))}
    </span>
  );
}
