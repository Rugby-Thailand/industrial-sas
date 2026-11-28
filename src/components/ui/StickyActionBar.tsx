"use client";
import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const POSITIONS = {
  sticky:
    "sticky bottom-0 z-20 -mx-3 mt-6 bg-surface/95 backdrop-blur md:-mx-4",
  fixed: "fixed inset-x-0 bottom-0 z-20 m-0 bg-surface shadow-lg",
  responsive:
    "fixed inset-x-0 bottom-0 z-30 m-0 bg-surface shadow-lg md:static md:bottom-auto md:border-0 md:bg-transparent md:p-0 md:shadow-none",
} as const;

/** The element whose scrolling moves content underneath a pinned bar. */
function coveredScroller(bar: HTMLElement) {
  for (let node = bar.parentElement; node; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.documentElement;
}

/**
 * Bars sharing a scroller pool their insets: the tallest pinned bar wins, and
 * the scroller's own inline scroll-padding-bottom is kept as a floor and
 * restored when the last bar leaves, so no bar clears another's inset.
 */
const insets = new Map<
  HTMLElement,
  { readonly original: string; readonly bars: Map<HTMLElement, number> }
>();

function setInset(scroller: HTMLElement, bar: HTMLElement, height: number) {
  let entry = insets.get(scroller);
  if (!entry) {
    entry = {
      original: scroller.style.scrollPaddingBottom,
      bars: new Map(),
    };
    insets.set(scroller, entry);
  }
  if (height > 0) entry.bars.set(bar, height);
  else entry.bars.delete(bar);
  const tallest = Math.max(0, ...entry.bars.values());
  if (tallest === 0) {
    scroller.style.scrollPaddingBottom = entry.original;
    insets.delete(scroller);
    return;
  }
  const inset = `${tallest + 8}px`;
  scroller.style.scrollPaddingBottom = entry.original
    ? `max(${entry.original}, ${inset})`
    : inset;
}

/**
 * Fixed modes report their actual height to the nearest PageContainer action
 * inset. Whenever the bar is pinned (fixed or sticky) its height also becomes
 * the covered scroller's `scroll-padding-bottom`, so keyboard focus and
 * scroll-into-view stop above the bar instead of underneath it.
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
    const bar = ref.current;
    if (!bar) return;
    const scope =
      placement === "sticky"
        ? null
        : bar.closest<HTMLElement>("[data-action-scope]");
    // The covered scroller can change with the viewport: the desktop shell's
    // short-height rule turns <main> visible and scrolls its inset instead.
    // Re-resolve on every measure and move only this bar's contribution.
    let scroller: HTMLElement | undefined;
    const measure = () => {
      const height = bar.getBoundingClientRect().height;
      if (height > 0)
        scope?.style.setProperty("--sticky-action-height", `${height}px`);
      const pinned = /^(fixed|sticky)$/.test(getComputedStyle(bar).position);
      const current = coveredScroller(bar);
      if (scroller && scroller !== current) setInset(scroller, bar, 0);
      scroller = current;
      setInset(current, bar, pinned ? height : 0);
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
      scope?.style.removeProperty("--sticky-action-height");
      if (scroller) setInset(scroller, bar, 0);
    };
  }, [placement]);
  return (
    <div
      ref={ref}
      {...props}
      className={cn(
        "border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]",
        POSITIONS[placement],
        className,
      )}
    />
  );
}
