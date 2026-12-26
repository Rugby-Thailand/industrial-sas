"use client";

import {
  CircleAlert,
  CircleCheck,
  Clock,
  ClockAlert,
  Coffee,
  Thermometer,
  TreePalm,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { weekdayName } from "../format";
import { daysBetween, shiftOf } from "../parts/dayLine";
import { shortDate } from "../parts/shortDate";
import { useDayWords } from "../parts/useDayWords";
import type { TeamDay } from "./types";

export interface TeamStatus {
  readonly icon: LucideIcon;
  readonly ink: string;
  readonly text: string;
}

const DANGER = { icon: CircleAlert, ink: "text-danger" };
const WARNING = { icon: ClockAlert, ink: "text-warning" };
const WAITING = { icon: Clock, ink: "text-pending" };

/** One short status for a day; the oldest problem names its own day. */
export function useTeamStatus(today: string, timezone: string) {
  const t = useTranslations("Hr.team.status");
  const types = useTranslations("Hr.leave.types");
  const locale = useLocale();
  const words = useDayWords(timezone);
  // Seven days ago has today's weekday, so only then the date is needed.
  const dayName = (day: TeamDay) =>
    day.date === today
      ? ""
      : daysBetween(day.date, today) < 7
        ? weekdayName(day.weekday, locale)
        : shortDate(day.date, locale);
  return (day: TeamDay): TeamStatus => {
    const has = (chip: TeamDay["chips"][number]) => day.chips.includes(chip);
    const dated = (text: string) => {
      const name = dayName(day);
      if (name === "" || has("WORKING")) return text;
      return locale === "th" ? `${name} ${text}` : `${name}: ${text}`;
    };
    if (day.waiting?.kind === "LEAVE") {
      const type = day.waiting.leaveType;
      return {
        icon: type === "SICK" ? Thermometer : TreePalm,
        ink: "text-pending",
        text: dated(
          t("leaveWaiting", {
            type:
              type !== undefined && types.has(type) ? types(type) : t("leave"),
          }),
        ),
      };
    }
    if (has("PENDING_CORRECTION"))
      return { ...WAITING, text: dated(t("fixWaiting")) };
    if (has("MISSING_END")) return { ...WARNING, text: dated(t("noEnd")) };
    if (has("MISSING_RECORD")) return { ...DANGER, text: dated(t("noRecord")) };
    if (has("NOT_CLOCKED_IN"))
      return day.remindedAt == null
        ? { ...DANGER, text: t("notIn") }
        : {
            ...DANGER,
            text: t("reminded", { time: words.time(day.remindedAt) }),
          };
    if (has("UNPLANNED_WORK"))
      return { ...WARNING, text: dated(t("unplanned")) };
    if (has("NEEDS_REVIEW")) return { ...WARNING, text: dated(t("check")) };
    if (has("LEAVE"))
      return { icon: TreePalm, ink: "text-pending", text: t("leave") };
    if (has("ABSENT")) return { ...DANGER, text: t("absent") };
    if (day.lateMinutes > 0)
      return { ...WARNING, text: words.late(day.lateMinutes) };
    if (day.endAt !== null)
      return {
        icon: CircleCheck,
        ink: "text-success",
        text: t("left", { time: words.time(day.endAt) }),
      };
    if (day.startAt !== null)
      return { icon: CircleCheck, ink: "text-success", text: t("in") };
    const shift = shiftOf(day);
    return shift === null
      ? { icon: Coffee, ink: "text-muted", text: t("off") }
      : {
          icon: Clock,
          ink: "text-muted",
          text: `${shift.startTime}–${shift.endTime}`,
        };
  };
}
