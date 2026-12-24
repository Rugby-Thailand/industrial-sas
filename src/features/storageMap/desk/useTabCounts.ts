"use client";

import type { DeskTab } from "./pages";

/** How many things wait behind a tab. */
export function useTabCounts(): Partial<Record<DeskTab, number>> {
  return {};
}
