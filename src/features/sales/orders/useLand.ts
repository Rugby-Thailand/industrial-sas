"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A step often takes its own button with it: an answered card, a send that was
 * taken back. Focus then goes on to what stands there now (`[data-land]`, else
 * `box`), so a keyboard does not start over at the top of the page.
 */
export function useLand() {
  const box = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const go = () => {
      const now = document.activeElement;
      // It moved somewhere by itself, such as back to a button that stayed.
      if (now && now !== document.body) return;
      const next = box.current?.querySelector<HTMLElement>("[data-land]");
      (next ?? box.current)?.focus();
    };
    // Again for a dialog that takes a moment to close.
    const timers = [setTimeout(go), setTimeout(go, 300)];
    return () => timers.forEach(clearTimeout);
  }, [asked]);
  return { box, land: () => setAsked((count) => count + 1) };
}
