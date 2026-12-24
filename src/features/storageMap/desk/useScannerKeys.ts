"use client";

import { useEffect, useRef } from "react";

/** A scanner types much faster than a person does. */
const FAST_MS = 60;
const SHORTEST = 3;
const FIELD = "input, textarea, select, [contenteditable=true]";

/**
 * A hand scanner works anywhere on the page: a quick run of letters that
 * ends with Enter is a code, also while no field has the focus.
 */
export function useScannerKeys(onCode: (code: string) => void) {
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  });
  useEffect(() => {
    let text = "";
    let last = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as Element | null)?.closest?.(FIELD)) return;
      const quick = event.timeStamp - last < FAST_MS;
      last = event.timeStamp;
      if (event.key === "Enter") {
        const code = quick ? text : "";
        text = "";
        if (code.length < SHORTEST) return;
        // The button that has the focus must not be pressed by the scan.
        event.preventDefault();
        event.stopPropagation();
        latest.current(code);
      } else if (event.key.length === 1)
        text = quick ? text + event.key : event.key;
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
}
