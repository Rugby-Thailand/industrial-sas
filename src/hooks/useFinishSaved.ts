"use client";

import { useEffect, useRef, useState } from "react";
import type { NavigationDraftControl } from "@/components/navigation/navigationDraft";

/**
 * Leaves a saved form or dialog: call the returned function once the write is
 * answered. `finish` runs when nothing of the write blocks the page any more
 * (a blocked dialog can't be left), after settling only this form's draft, so
 * unsaved work under it stays as it is without a question. Pass no guard when
 * nothing was typed: a draft settled while clean would ignore the next one.
 */
export function useFinishSaved(
  guard: NavigationDraftControl | undefined,
  blocked: boolean,
  finish: () => void,
) {
  const waiting = useRef(false);
  const [saves, setSaves] = useState(0);
  const latest = useRef(finish);
  useEffect(() => {
    latest.current = finish;
  });
  useEffect(() => {
    if (blocked || !waiting.current) return;
    waiting.current = false;
    if (guard) guard.settle(() => latest.current(), { foregroundOnly: true });
    else latest.current();
  }, [blocked, guard, saves]);
  return () => {
    waiting.current = true;
    setSaves((count) => count + 1);
  };
}
