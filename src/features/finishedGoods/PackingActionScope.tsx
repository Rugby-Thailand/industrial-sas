"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Keep an already-focused packing field visible when its measured footer grows. */
export function PackingActionScope({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scope = ref.current;
    if (!scope) return;
    let frame = 0;
    const keepFocusedFieldVisible = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const input = document.activeElement;
        if (input instanceof HTMLInputElement && scope.contains(input))
          input.scrollIntoView({ block: "nearest" });
      });
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(keepFocusedFieldVisible);
    observer?.observe(scope);
    scope.addEventListener("focusin", keepFocusedFieldVisible);
    window.addEventListener("resize", keepFocusedFieldVisible);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scope.removeEventListener("focusin", keepFocusedFieldVisible);
      window.removeEventListener("resize", keepFocusedFieldVisible);
    };
  }, []);
  return (
    <div
      ref={ref}
      data-action-scope=""
      className="space-y-5 pb-[var(--sticky-action-height,10rem)] md:pb-0 [&_input]:scroll-mb-[calc(var(--sticky-action-height,10rem)+1rem)] md:[&_input]:scroll-mb-4"
    >
      {children}
    </div>
  );
}
