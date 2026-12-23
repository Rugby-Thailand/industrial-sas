import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { STATUS_TONES, type StatusTone } from "./statusTones";

/**
 * A small borderless word beside a title ("Filtered", "Now", "As of 3 Dec"),
 * in a status tone's fill and ink. For a status of a record, use StatusBadge,
 * which adds the glyph and the border.
 */
export function Tag({
  children,
  tone = "accent",
  title,
}: {
  readonly children: ReactNode;
  readonly tone?: StatusTone;
  readonly title?: string;
}) {
  const { surface, ink } = STATUS_TONES[tone];
  return (
    <span
      title={title}
      className={cn(
        "rounded px-1.5 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap",
        surface,
        ink,
      )}
    >
      {children}
    </span>
  );
}
