import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  plain: "bg-raised text-muted",
  accent: "bg-selected text-link",
  warning: "bg-warning-surface text-warning",
} as const;

/** What kind of thing a row is, where a list has several kinds. */
export function RowIcon({
  icon: Icon,
  said,
  tone = "accent",
}: {
  readonly icon: LucideIcon;
  /** The same in words, for a screen reader and on hover. */
  readonly said: string;
  readonly tone?: keyof typeof TONES;
}) {
  return (
    <span
      title={said}
      data-visual=""
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md",
        TONES[tone],
      )}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="sr-only">{said}</span>
    </span>
  );
}
