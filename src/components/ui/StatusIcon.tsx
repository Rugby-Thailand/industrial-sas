import {
  AlertTriangle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { STATUS_TONES, type StatusTone } from "./statusTones";

export type StatusIconTone = Extract<
  StatusTone,
  "danger" | "warning" | "accent" | "success"
>;

const ICONS: Readonly<Record<StatusIconTone, LucideIcon>> = {
  danger: CircleAlert,
  warning: AlertTriangle,
  accent: CircleHelp,
  success: CircleCheck,
};

/**
 * A status colour never stands alone: the icon carries it, a label beside it
 * names it. A tile in the tone's fill and ink (StatusBadge's colours), 28 px
 * or 16 px when `small`; `plain` draws the 18 px icon alone, in the tone's
 * mark colour. Decoration only: the label is what assistive tech hears.
 */
export function StatusIcon({
  tone,
  small = false,
  plain = false,
}: {
  readonly tone: StatusIconTone;
  readonly small?: boolean;
  readonly plain?: boolean;
}) {
  const Icon = ICONS[tone];
  const { surface, ink, mark } = STATUS_TONES[tone];
  if (plain)
    return <Icon aria-hidden className={cn("size-[18px] shrink-0", mark)} />;
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center",
        small ? "size-4 rounded" : "size-7 rounded-md",
        surface,
        ink,
      )}
    >
      <Icon className={small ? "size-3" : "size-4"} />
    </span>
  );
}
