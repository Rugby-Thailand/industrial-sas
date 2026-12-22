import {
  CircleAlert,
  Clock,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { STATUS_TONES, type StatusTone } from "./statusTones";

export type BadgeTone = StatusTone;

/** Tones that ask for someone's attention, so they get a fill. */
const LOUD: Partial<Record<BadgeTone, LucideIcon>> = {
  warning: TriangleAlert,
  danger: CircleAlert,
};

const DOTS: Readonly<
  Record<Exclude<BadgeTone, "warning" | "danger" | "pending">, string>
> = {
  success: "bg-success",
  accent: "bg-link",
  neutral: "bg-muted",
  muted: "border-[1.5px] border-muted",
};

/**
 * A record's status. Only problems get a colour fill; waiting shows a clock
 * and a normal state is a small dot, both beside plain text, so a long list
 * stays quiet and the exception is what you see.
 */
export function StatusBadge({
  tone,
  label,
  title,
  icon,
  compact = false,
  children,
}: {
  readonly tone: BadgeTone;

  readonly label: string;

  readonly title?: string;

  /** Replaces the tone's own mark. */
  readonly icon?: ReactNode;

  /** 11 px text for a dense card, under a value. */
  readonly compact?: boolean;

  readonly children?: ReactNode;
}) {
  const { surface, ink, mark } = STATUS_TONES[tone];
  const Loud = LOUD[tone];
  const markSize = compact ? "size-3" : "size-3.5";
  return (
    <span
      className={cn(
        "inline-flex items-center font-medium whitespace-nowrap",
        compact ? "text-[11px] leading-4" : "text-xs leading-4",
        Loud
          ? cn("gap-1 rounded-md px-1.5 py-0.5", surface, ink)
          : cn("gap-1.5", tone === "muted" ? "text-muted" : "text-text"),
      )}
      {...(title === undefined ? {} : { title })}
    >
      <span
        aria-hidden="true"
        className={cn("inline-flex shrink-0", !Loud && mark)}
      >
        {icon ??
          (Loud ? (
            <Loud className={markSize} />
          ) : tone === "pending" ? (
            <Clock className={markSize} />
          ) : (
            <span
              className={cn(
                "size-2 rounded-full forced-colors:border forced-colors:border-current",
                DOTS[tone as keyof typeof DOTS],
              )}
            />
          ))}
      </span>
      <span>{label}</span>
      {children}
    </span>
  );
}
