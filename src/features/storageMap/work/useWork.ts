"use client";

import { useMemo } from "react";
import { useDesk } from "../desk/DeskContext";
import { useDayOf } from "../parts/useDayOf";
import { boardWork } from "./waiting";

export function useWork() {
  const { board, today, now } = useDesk();
  const dayOf = useDayOf();
  return useMemo(
    () => boardWork(board, { today, now, dayOf }),
    [board, today, now, dayOf],
  );
}
