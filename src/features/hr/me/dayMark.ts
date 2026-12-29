/** What one day of the month was, as the person who worked it sees it. */
import {
  CircleAlert,
  CircleX,
  Clock,
  ClockAlert,
  LogOut,
  PartyPopper,
  TreePalm,
  type LucideIcon,
} from "lucide-react";

import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";

type MyTime = Extract<RefValue<typeof hrRefs.myTime>, { readonly ok: true }>;
export type MyDay = MyTime["days"][number];

/** In the order in which a month is summed up: what to do comes first. */
export const DAY_MARKS = [
  /** A time is missing. */
  "FIX",
  /** Somebody else has to look at it. */
  "WAITING",
  "ABSENT",
  "LATE",
  "EARLY",
  "LEAVE",
  "HOLIDAY",
  "FINE",
] as const;
export type DayMark = (typeof DAY_MARKS)[number];

/** Null for a day off, and for today until something can be said about it. */
export function markOf(
  day: Pick<MyDay, "chips" | "plan" | "lateMinutes" | "earlyLeaveMinutes"> & {
    readonly leaveMinutes?: number;
  },
): DayMark | null {
  const has = (...chips: readonly MyDay["chips"][number][]) =>
    chips.some((chip) => day.chips.includes(chip));
  if (has("PENDING_CORRECTION")) return "WAITING";
  if (has("MISSING_END", "MISSING_RECORD")) return "FIX";
  if (has("UNPLANNED_WORK", "NEEDS_REVIEW")) return "WAITING";
  if (has("ABSENT")) return "ABSENT";
  if (day.lateMinutes > 0 || has("LATE", "VERY_LATE")) return "LATE";
  if (has("EARLY_LEAVE")) return "EARLY";
  if (has("LEAVE")) return "LEAVE";
  if (has("NONWORKING"))
    return "holidayName" in day.plan && day.plan.holidayName !== undefined
      ? "HOLIDAY"
      : null;
  if (!has("ON_TIME", "WORKED") || has("WORKING")) return null;
  // Some hours of leave on a day that was fine for the rest.
  return (day.leaveMinutes ?? 0) > 0 ? "LEAVE" : "FINE";
}

/** A fine day is a dot, so the others stand out. */
export const MARK_LOOK: Readonly<
  Record<DayMark, { readonly icon: LucideIcon | null; readonly ink: string }>
> = {
  FIX: { icon: CircleAlert, ink: "text-danger" },
  WAITING: { icon: Clock, ink: "text-pending" },
  ABSENT: { icon: CircleX, ink: "text-danger" },
  LATE: { icon: ClockAlert, ink: "text-warning" },
  EARLY: { icon: LogOut, ink: "text-warning" },
  LEAVE: { icon: TreePalm, ink: "text-pending" },
  HOLIDAY: { icon: PartyPopper, ink: "text-pending" },
  FINE: { icon: null, ink: "bg-success" },
};
