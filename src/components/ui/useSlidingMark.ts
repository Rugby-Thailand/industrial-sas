"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Each option owns a mark, sized by CSS. Move only the selected one from
 * the previous place. Measuring both after selection accounts for unequal
 * labels, font changes and resizes without observing every option.
 */
export function useSlidingMark(value: string | undefined) {
  const selected = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const from = previous.current;
    const to = selected.current;
    previous.current = to;
    if (
      !from?.isConnected ||
      !to?.animate ||
      from === to ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    const start = from.getBoundingClientRect();
    const end = to.getBoundingClientRect();
    if (!start.width || !end.width) return;
    const distance = start.left - end.left + (start.width - end.width) / 2;
    const slide = to.animate(
      [
        {
          transform: `translateX(${distance}px) scaleX(${start.width / end.width})`,
        },
        { transform: "none" },
      ],
      { duration: 300, easing: "cubic-bezier(.2,.85,.3,1.08)" },
    );
    return () => slide.cancel();
  }, [value]);

  return selected;
}
