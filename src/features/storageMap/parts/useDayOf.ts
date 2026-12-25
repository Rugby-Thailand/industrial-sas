"use client";

import { useMemo } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { businessDate } from "../../../../convex/model/finishedGoods/dailyHistory";

/** The day of a moment, in the time zone of the organisation. */
export function useDayOf() {
  const { organization } = useWorkspace();
  const timezone = organization?.timezone;
  return useMemo(() => (at: number) => businessDate(timezone, at), [timezone]);
}
