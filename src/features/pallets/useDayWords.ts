"use client";

import { useBusinessDateText } from "@/hooks/useBusinessClock";

/** A delivery day in the few forms the job pages write it. */
export function useDayWords() {
  const weekday = useBusinessDateText({ weekday: "short" });
  const date = useBusinessDateText({ day: "numeric" });
  const month = useBusinessDateText({ month: "short" });
  const short = useBusinessDateText({ weekday: "short", day: "numeric" });
  const full = useBusinessDateText({
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return { weekday, date, month, short, full };
}
