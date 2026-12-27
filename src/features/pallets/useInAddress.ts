"use client";

import { useCallback } from "react";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";
import { guardedNavigate } from "@/lib/navigationGuard";

/**
 * The job, truck or building that is open on the page is in its address, so a link
 * can name it and coming back finds it open. Opening one is no step of its
 * own, unless the whole view changes: Back then returns to the view before it.
 */
export function useInAddress(key: "job" | "truck" | "seen" | "building") {
  const { search } = useBrowserQuery();
  const id = new URLSearchParams(search).get(key);
  const open = useCallback(
    (next: string | null, asStep = false) => {
      const write = () =>
        updateBrowserQuery(
          (query) => {
            if (next === null) query.delete(key);
            else query.set(key, next);
          },
          { mode: asStep ? "push" : "replace" },
        );
      if (asStep) guardedNavigate(write);
      else write();
    },
    [key],
  );
  return [id, open] as const;
}
