"use client";

import { useCallback } from "react";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";

/**
 * The job that is open on the page is in its address, so a link can name it
 * and coming back finds it open. Opening one is no step of its own.
 */
export function useJobInAddress() {
  const { search } = useBrowserQuery();
  const jobId = new URLSearchParams(search).get("job");
  const open = useCallback((next: string | null) => {
    updateBrowserQuery((query) => {
      if (next === null) query.delete("job");
      else query.set("job", next);
    });
  }, []);
  return [jobId, open] as const;
}
