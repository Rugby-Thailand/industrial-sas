"use client";

import { jobsOf, useJobs } from "../work/jobs";
import type { DeskTab } from "./pages";

/**
 * How many jobs wait behind a tab: all of "To do", and the counts somebody has
 * to approve. No number while a part is still on its way.
 */
export function useTabCounts(): Partial<Record<DeskTab, number>> {
  const { counts, waiting, ready } = useJobs();
  if (!ready) return {};
  return {
    todo: jobsOf(counts),
    counts: waiting.counts.items.filter(({ status }) => status === "REVIEW")
      .length,
  };
}
