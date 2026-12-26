import {
  ArrowLeftRight,
  CalendarDays,
  CalendarSync,
  ClockAlert,
  ClockPlus,
  HandCoins,
  MapPin,
  Receipt,
  TreePalm,
  type LucideIcon,
} from "lucide-react";

/** Everything a person can ask for, in the order people meet it. */
export const ASK_KINDS = [
  "LEAVE",
  "TIME_FIX",
  "OVERTIME",
  "OFFSITE",
  "SHIFT_SWAP",
  "SHIFT_CHANGE",
  "HOLIDAY_CHANGE",
  "EXPENSE",
  "ADVANCE",
] as const;
export type AskKind = (typeof ASK_KINDS)[number];

/** The picture of each kind, the same for staff and in settings. */
export const KIND_ICON: Readonly<Record<AskKind, LucideIcon>> = {
  LEAVE: TreePalm,
  TIME_FIX: ClockAlert,
  OVERTIME: ClockPlus,
  OFFSITE: MapPin,
  SHIFT_SWAP: ArrowLeftRight,
  SHIFT_CHANGE: CalendarSync,
  HOLIDAY_CHANGE: CalendarDays,
  EXPENSE: Receipt,
  ADVANCE: HandCoins,
};
