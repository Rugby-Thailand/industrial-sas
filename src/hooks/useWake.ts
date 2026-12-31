"use client";

import { useEffect, useRef } from "react";
import { play, SPRING } from "@/lib/browser/motion";

/** For the button that comes next: it stirs once, when its time has come. */
export function useWake(ready: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const before = useRef(ready);
  useEffect(() => {
    if (ready && !before.current)
      play(button.current, [{ scale: 0.94 }, { scale: 1 }], {
        duration: 420,
        easing: SPRING,
      });
    before.current = ready;
  }, [ready]);
  return button;
}
