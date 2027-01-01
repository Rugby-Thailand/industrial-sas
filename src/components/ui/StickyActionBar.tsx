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

/** How high each sticky bar is that covers the end of one scrolling box. */
const covered = new WeakMap<HTMLElement, Map<Element, number>>();

/** Between the typed line and the bar, for marks under a line of Thai. */
const ROOM = 8;

function cover(box: HTMLElement, bar: Element, height: number) {
  const bars = covered.get(box) ?? new Map<Element, number>();
  covered.set(box, bars);
  if (height > 0) bars.set(bar, height);
  else bars.delete(bar);
  const most = Math.max(0, ...bars.values());
  if (most > 0) {
    box.style.setProperty("--sticky-bar-room", `${most + ROOM}px`);
    box.setAttribute("data-bar-box", "");
  } else {
    box.style.removeProperty("--sticky-bar-room");
    box.removeAttribute("data-bar-box");
  }
}

const scrolls = (element: HTMLElement) =>
  /auto|scroll/u.test(getComputedStyle(element).overflowY);

/**
 * Tells the box that scrolls how much of its end the bar covers. A rule in
 * `globals.css` keeps that room free while a text field outside of the bar has
 * focus, so that the field and the line being typed stay above the bar.
 */
function keepClear(bar: HTMLElement) {
  let box: HTMLElement | null = null;
  const measure = () => {
    let next = bar.parentElement;
    while (next && !scrolls(next)) next = next.parentElement;
    // Another box scrolls on a low screen, as with the keyboard open.
    if (box && box !== next) cover(box, bar, 0);
    box = next;
    if (box) cover(box, bar, Math.ceil(bar.getBoundingClientRect().height));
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
    if (box) cover(box, bar, 0);
  };
}

/**
 * The page's actions at the bottom of the screen, above the module's bottom
 * bar where there is one. Fixed modes report their actual height to the
 * nearest PageContainer action inset. A sticky one reports it to the box that
 * scrolls, for its scroll padding.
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
    if (placement === "sticky") return bar ? keepClear(bar) : undefined;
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
      data-sticky-bar={placement === "sticky" ? "" : undefined}
      className={cn(
        "border-t border-border px-4 py-3 pb-[max(0.75rem,var(--safe-bottom,env(safe-area-inset-bottom)))]",
        POSITIONS[placement],
        className,
      )}
    />
  );
}
