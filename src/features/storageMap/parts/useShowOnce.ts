"use client";

import { useEffect, useRef } from "react";
import { useDesk } from "../desk/DeskContext";

/**
 * Turns the map to these places when the page opens, and then leaves it.
 * Another `about` is another thing to look at.
 */
export function useShowOnce(codes: readonly string[], about = "") {
  const { show } = useDesk();
  const shown = useRef<string>(undefined);
  useEffect(() => {
    if (shown.current === about || codes.length === 0) return;
    shown.current = about;
    show(codes);
  }, [codes, about, show]);
}
