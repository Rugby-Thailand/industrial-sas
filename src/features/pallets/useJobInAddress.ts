"use client";

import { useCallback } from "react";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";
import { guardedNavigate } from "@/lib/navigationGuard";

const KEY = "job";

/**
 * The job that is open on the page is in its address, so a link can name it
 * and coming back finds it open. Opening one is no step of its own, unless
 * the whole view changes: Back then returns to the view before it.
 */
export function useJobInAddress() {
  const { search } = useBrowserQuery();
  const jobId = new URLSearchParams(search).get(KEY);
  const open = useCallback((next: string | null, asStep = false) => {
    const write = () =>
      updateBrowserQuery(
        (query) => {
          if (next === null) query.delete(KEY);
          else query.set(KEY, next);
        },
        { mode: asStep ? "push" : "replace" },
      );
    if (asStep) guardedNavigate(write);
    else write();
  }, []);
  return [jobId, open] as const;
}
