"use client";

import { useMemo } from "react";
import { openWork } from "../work/waiting";
import { useDesk } from "./DeskContext";
import type { DeskTab } from "./pages";

/** How many things wait behind a tab, from what the map has loaded already. */
export function useTabCounts(): Partial<Record<DeskTab, number>> {
  const { board } = useDesk();
  return useMemo(() => openWork(board), [board]);
}
