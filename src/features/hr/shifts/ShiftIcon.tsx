import {
  Minus,
  Moon,
  Sun,
  Sunset,
  TreePalm,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

import type { ShiftColor } from "./types";
import { shiftKind, type Mark, type ShiftKind } from "./weekModel";

export const KIND_ICON: Readonly<Record<ShiftKind, LucideIcon>> = {
  MORNING: Sun,
  AFTERNOON: Sunset,
  NIGHT: Moon,
};

// Saved names keep their colours: cat-1 is Tailwind's sky-600, and so on.
const CATEGORY: Readonly<Record<ShiftColor, number>> = {
  sky: 1,
  teal: 2,
  green: 3,
  amber: 4,
  rose: 5,
  violet: 6,
  slate: 7,
};
/**
 * The person's colour, pulled a little towards the text so a line icon with
 * no word beside it keeps its contrast in light and dark.
 */
export const shiftInk = (color: ShiftColor) => ({
  color: `color-mix(in oklab, var(--token-cat-${CATEGORY[color] ?? CATEGORY.slate}) 72%, var(--token-text))`,
});

/** Sun, half sun or moon by start time, in the shift's own colour. */
export function ShiftIcon({
  startTime,
  color,
  className,
}: {
  readonly startTime: string;
  /** Left out for usual hours, which belong to no shift. */
  readonly color?: ShiftColor | undefined;
  readonly className?: string;
}) {
  const Icon = KIND_ICON[shiftKind(startTime)];
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", !color && "text-muted", className)}
      style={color === undefined ? undefined : shiftInk(color)}
    />
  );
}

/** One day as a picture. It is decorative: the words belong to its owner. */
export function MarkIcon({
  mark,
  className,
}: {
  readonly mark: Mark;
  readonly className?: string;
}) {
  switch (mark.kind) {
    case "SHIFT":
      return (
        <ShiftIcon
          startTime={mark.shift.startTime}
          color={mark.shift.color}
          {...(className === undefined ? {} : { className })}
        />
      );
    case "USUAL":
      return (
        <ShiftIcon
          startTime={mark.hours.startTime}
          {...(className === undefined ? {} : { className })}
        />
      );
    case "LEAVE":
      return (
        <TreePalm
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-pending", className)}
        />
      );
    case "OFF":
    case "HOLIDAY":
      return (
        <Minus
          aria-hidden="true"
          className={cn("size-3.5 shrink-0 text-muted", className)}
        />
      );
    case "NONE":
      return null;
  }
}
