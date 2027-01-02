"use client";

import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import type { BusinessClock } from "@/hooks/useBusinessClock";
import { businessClock } from "../../../convex/model/finishedGoods/dailyHistory";
import { addDays } from "../../../convex/model/hr/calendar";
import { useDayWords } from "./useDayWords";

/** When something should be there: "Today 14:00", "Fri 11 Dec 14:00". */
export function useExpected({ today }: Pick<BusinessClock, "today">) {
  const t = useTranslations("PalletsFloor.road");
  const { organization } = useWorkspace();
  const { full } = useDayWords();
  return (at: number) => {
    const { today: day, time } = businessClock(
      organization?.timezone ?? "UTC",
      at,
    );
    const word =
      day === today
        ? "today"
        : day === addDays(today, 1)
          ? "tomorrow"
          : day === addDays(today, -1)
            ? "yesterday"
            : null;
    return `${word ? t(`days.${word}`) : full(day)} ${time}`;
  };
}
