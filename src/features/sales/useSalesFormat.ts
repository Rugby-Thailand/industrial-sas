"use client";

import { useLocale, useTranslations } from "next-intl";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import {
  businessDateIn,
  formatBusinessDate,
  formatTime,
} from "@/lib/dateFormat";

/** The factory's own, for somebody whose workspace read is not there. */
const HOME_ZONE = "Asia/Bangkok";

export function useSalesFormat() {
  const t = useTranslations("Sales");
  const locale = useLocale();
  const { organization } = useWorkspace();
  const zone = organization?.timezone ?? HOME_ZONE;
  const today = useBusinessDate(zone);
  const day = (date: string) =>
    formatBusinessDate(date, locale, { short: true });
  return {
    today,
    day,
    dayOf: (instant: number) => businessDateIn(instant, zone),
    /** "09:12" today, "Yesterday", then the day. */
    when: (instant: number) => {
      const date = businessDateIn(instant, zone);
      if (date === today) return formatTime(instant, locale, zone);
      if (today && Date.parse(today) - Date.parse(date) === 86_400_000)
        return t("yesterday");
      return day(date);
    },
  };
}
