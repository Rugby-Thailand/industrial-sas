"use client";

import { useMemo } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { businessDate } from "../../../../convex/model/finishedGoods/dailyHistory";
import { useDesk } from "../desk/DeskContext";
import { boardWork } from "./waiting";

/** Days are counted in the time zone of the organisation. */
export function useDayOf() {
  const { organization } = useWorkspace();
  const timezone = organization?.timezone;
  return useMemo(() => (at: number) => businessDate(timezone, at), [timezone]);
}

export function useWork() {
  const { board, today, now } = useDesk();
  const dayOf = useDayOf();
  return useMemo(
    () => boardWork(board, { today, now, dayOf }),
    [board, today, now, dayOf],
  );
}
