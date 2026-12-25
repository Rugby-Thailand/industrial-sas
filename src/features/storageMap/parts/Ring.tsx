import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const R = 15.5;
const ROUND = 2 * Math.PI * R;

/**
 * How far something is, as a ring with a figure or an icon in it. It says
 * nothing by itself: the words stand beside it.
 */
export function Ring({
  share,
  children,
  className,
}: {
  readonly share: number;
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  const part = Math.min(1, Math.max(0, share));
  return (
    <span
      aria-hidden="true"
      data-visual=""
      className={cn(
        "relative grid size-9 shrink-0 place-items-center text-[0.6875rem] leading-none font-semibold text-text tabular-nums [&>svg:not([data-ring])]:size-4",
        className,
      )}
    >
      <svg
        data-ring=""
        viewBox="0 0 36 36"
        className="absolute inset-0 size-full -rotate-90"
      >
        <circle
          cx="18"
          cy="18"
          r={R}
          fill="none"
          strokeWidth="4"
          className="stroke-data-track"
        />
        {part > 0 ? (
          <circle
            cx="18"
            cy="18"
            r={R}
            fill="none"
            strokeWidth="4"
            strokeDasharray={`${part * ROUND} ${ROUND}`}
            className="stroke-data-1"
          />
        ) : null}
      </svg>
      <span className="relative [&>svg]:size-4">{children}</span>
    </span>
  );
}
