"use client";

import { useTranslations } from "next-intl";

import { useDayWords } from "../parts/useDayWords";
import { markOf, type MyDay } from "./dayMark";

/** What a day was in a few words: `สาย 12 นาที`, `ไม่มีเวลาออก`. */
export function useMarkWords(timezone: string) {
  const t = useTranslations("Hr.month");
  const words = useDayWords(timezone);
  return (day: MyDay): string => {
    const has = (chip: MyDay["chips"][number]) => day.chips.includes(chip);
    const early =
      day.earlyLeaveMinutes > 0
        ? [t("early", { time: words.minutes(day.earlyLeaveMinutes) })]
        : [];
    const leave =
      day.leavePart && day.leaveMinutes > 0
        ? [`${t("mark.LEAVE")} ${words.minutes(day.leaveMinutes)}`]
        : [];
    const mark = markOf(day);
    switch (mark) {
      case "FIX":
        return t(has("MISSING_END") ? "noOut" : "noTime");
      case "WAITING":
        return t(has("PENDING_CORRECTION") ? "fixWaiting" : "checking");
      case "LATE":
        return [
          day.lateMinutes > 0 ? words.late(day.lateMinutes) : t("mark.LATE"),
          ...early,
          ...leave,
        ].join(" · ");
      case "EARLY":
        return [early[0] ?? t("mark.EARLY"), ...leave].join(" · ");
      case "LEAVE":
        return leave[0] ?? t("mark.LEAVE");
      case "HOLIDAY":
        return "holidayName" in day.plan && day.plan.holidayName !== undefined
          ? day.plan.holidayName
          : t("mark.HOLIDAY");
      case null:
        return t(
          has("WORKING") ? "working" : has("NONWORKING") ? "off" : "notYet",
        );
      default:
        return t(`mark.${mark}`);
    }
  };
}
