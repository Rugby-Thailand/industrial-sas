"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { businessClock } from "../../../convex/model/finishedGoods/dailyHistory";
import { useDayWords } from "./useDayWords";

/** When something was: "07:40" today, "Mon 28, 07:40" on another day. */
export function useMoment(today: string) {
  const { organization } = useWorkspace();
  const { short } = useDayWords();
  return (at: number) => {
    const { today: date, time } = businessClock(
      organization?.timezone ?? "UTC",
      at,
    );
    return date === today ? time : `${short(date)}, ${time}`;
  };
}
