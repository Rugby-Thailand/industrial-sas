"use client";

import { RollingText } from "@/components/ui/changeMotion";
import { cn } from "@/lib/utils";

const TONES = {
  neutral: "bg-raised text-muted",
  accent: "bg-primary text-primary-foreground",
  danger: "bg-badge-danger-surface text-badge-danger",
} as const;

/**
 * How many wait behind a tab, filter or menu item, capped at 99+. `null` is
 * a count that couldn't be made: it shows “?”. The number is read out as
 * `label` when given.
 */
export function CountBadge({
  count,
  tone = "neutral",
  label,
  more = false,
  className,
}: {
  readonly count: number | null;
  /** Counting stopped early: shows “9+”. */
  readonly more?: boolean;
  readonly tone?: keyof typeof TONES;
  /** Spoken in place of the bare number, such as “3 alerts”. */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}) {
  const text =
    count === null ? "?" : count > 99 ? "99+" : `${count}${more ? "+" : ""}`;
  return (
    <span
      className={cn(
        "inline-grid h-[1.125rem] min-w-[1.125rem] shrink-0 place-items-center rounded-full px-1 text-[11px] leading-none font-semibold tabular-nums",
        TONES[tone],
        className,
      )}
    >
      <RollingText
        value={text}
        ariaHidden={label === undefined ? undefined : true}
      >
        {text}
      </RollingText>
      {label === undefined ? null : <span className="sr-only">{label}</span>}
    </span>
  );
}
