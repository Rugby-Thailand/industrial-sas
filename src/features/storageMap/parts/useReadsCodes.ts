"use client";

import { useCallback, useEffect, useRef } from "react";
import { useDesk } from "../desk/DeskContext";
import type { ScanAnswer } from "@/features/storageKit";

/**
 * For the map layer of a page that ticks what is scanned. A hand scanner types
 * wherever the focus is, so its answer is a message.
 */
export function useReadsCodes(read: (text: string) => ScanAnswer) {
  const { tell } = useDesk();
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  return useCallback(
    (text: string) => {
      tell({ text: latest.current(text).text });
      return true;
    },
    [tell],
  );
}
