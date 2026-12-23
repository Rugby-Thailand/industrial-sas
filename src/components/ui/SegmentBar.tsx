import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The ramp, light to dark, for ordered buckets only (age bands, days late).
 * Each step names its label ink.
 */
export const RAMP = [
  "bg-ramp-1 text-ramp-1-contrast",
  "bg-ramp-2 text-ramp-2-contrast",
  "bg-ramp-3 text-ramp-3-contrast",
  "bg-ramp-4 text-ramp-4-contrast",
] as const;

export interface Segment {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly valueLabel: string;
  /** 0 (lightest) to 3 (darkest) on the `RAMP`. */
  readonly step: 0 | 1 | 2 | 3;
  /** Status marker in the key, never colour alone. */
  readonly marker?: ReactNode;
}

/**
 * One bar split into ordered parts on the `RAMP`. A part wide enough prints its
 * count, and the key under it gives every count, so a clipped one is never
 * lost. `label` reads every part. Nothing to split draws nothing.
 */
export function SegmentBar({
  segments,
  label,
}: {
  readonly segments: readonly Segment[];
  readonly label: string;
}) {
  const total = segments.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return null;
  return (
    <div>
      <div role="img" aria-label={label} className="flex h-7 gap-0.5">
        {segments
          .filter((part) => part.value > 0)
          .map((part) => (
            <span
              key={part.id}
              className={cn(
                "grid min-w-1 place-items-center overflow-hidden rounded text-xs font-bold tabular-nums",
                RAMP[part.step],
              )}
              style={{ flex: `${part.value} 1 0` }}
            >
              {part.value / total >= 0.1 ? part.valueLabel : null}
            </span>
          ))}
      </div>
      <ul
        aria-hidden
        className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-muted"
      >
        {segments.map((part) => (
          <li key={part.id} className="flex items-center gap-1">
            {part.marker}
            <span
              className={cn(
                "size-3 rounded-[3px] border border-border-strong",
                RAMP[part.step],
              )}
            />
            {`${part.label} · ${part.valueLabel}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
