"use client";
import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const POSITIONS = {
  // Reaches past the page's own padding, so no strip of the page shows under
  // it. On a short sideways screen the whole window scrolls and has none.
  sticky:
    "sticky -bottom-3 z-20 -mx-3 mt-6 bg-surface/95 backdrop-blur sm:-bottom-4 md:-mx-4 [@media(max-height:30rem)]:bottom-0",
  fixed:
    "fixed inset-x-0 bottom-[var(--module-bar-height,0px)] z-20 m-0 bg-surface shadow-lg",
  responsive:
    "fixed inset-x-0 bottom-[var(--module-bar-height,0px)] z-30 m-0 bg-surface shadow-lg md:static md:bottom-auto md:border-0 md:bg-transparent md:p-0 md:shadow-none",
} as const;

/**
 * The page's actions at the bottom of the screen, above the module's bottom
 * bar where there is one. Fixed modes report their actual height to the
 * nearest PageContainer action inset.
 */
export function StickyActionBar({
  className,
  placement = "sticky",
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  readonly placement?: keyof typeof POSITIONS;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (placement === "sticky") return;
    const bar = ref.current;
    const scope = bar?.closest<HTMLElement>("[data-action-scope]");
    if (!bar || !scope) return;
    const measure = () => {
      const height = bar.getBoundingClientRect().height;
      if (height > 0)
        scope.style.setProperty("--sticky-action-height", `${height}px`);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(bar);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      scope.style.removeProperty("--sticky-action-height");
    };
  }, [placement]);
  return (
    <div
      ref={ref}
      {...props}
      className={cn(
        "border-t border-border px-4 py-3 pb-[max(0.75rem,var(--safe-bottom,env(safe-area-inset-bottom)))]",
        POSITIONS[placement],
        className,
      )}
    />
  );
}
