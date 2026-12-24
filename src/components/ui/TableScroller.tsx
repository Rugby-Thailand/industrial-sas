"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const EDGE_TOLERANCE_PX = 1;

interface OverflowEdges {
  readonly left: boolean;
  readonly right: boolean;
}

const NO_OVERFLOW: OverflowEdges = { left: false, right: false };

function measureEdges(el: HTMLElement): OverflowEdges {
  const maxScroll = el.scrollWidth - el.clientWidth;
  if (maxScroll <= EDGE_TOLERANCE_PX) return NO_OVERFLOW;
  return {
    left: el.scrollLeft > EDGE_TOLERANCE_PX,
    right: el.scrollLeft < maxScroll - EDGE_TOLERANCE_PX,
  };
}

export function TableScroller({
  label,
  testId,
  children,
  focusable = true,
  pinnedStart = false,
}: {
  readonly label: string;
  readonly focusable?: boolean;
  /**
   * The first column is sticky. Its own edge shows content scrolled under it,
   * using `in-data-[overflow-left=true]:`, so the left fade is not drawn.
   */
  readonly pinnedStart?: boolean;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  const t = useTranslations("Table");
  const hintId = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<OverflowEdges>(NO_OVERFLOW);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const next = measureEdges(scroller);
      setEdges((current) =>
        current.left === next.left && current.right === next.right
          ? current
          : next,
      );
    };
    const sync = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(measure);
    };

    sync();
    scroller.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);

    let resizeObserver: ResizeObserver | undefined;
    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(scroller);
      for (const child of scroller.children) {
        resizeObserver.observe(child);
      }
    };

    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(sync);
      observeChildren();
    }

    let mutationObserver: MutationObserver | undefined;
    if (typeof MutationObserver === "function") {
      mutationObserver = new MutationObserver(() => {
        observeChildren();
        sync();
      });
      mutationObserver.observe(scroller, { childList: true });
    }

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, []);

  const hasOverflow = edges.left || edges.right;

  return (
    <div
      className="relative min-w-0 overflow-hidden rounded-lg border border-border bg-surface"
      data-overflow-left={edges.left ? "true" : undefined}
      data-overflow-right={edges.right ? "true" : undefined}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <div
        ref={scrollerRef}
        role="region"
        aria-label={label}
        aria-describedby={hasOverflow ? hintId : undefined}
        tabIndex={focusable ? 0 : -1}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {children}
      </div>
      {pinnedStart ? null : (
        <div
          aria-hidden="true"
          data-scroll-fade="left"
          className={cn(
            "pointer-events-none absolute inset-y-0.5 left-0.5 z-[5] w-5 bg-linear-to-r from-text/10 to-transparent transition-opacity duration-150",
            edges.left ? "opacity-100" : "opacity-0",
          )}
        />
      )}
      <div
        aria-hidden="true"
        data-scroll-fade="right"
        className={cn(
          "pointer-events-none absolute inset-y-0.5 right-0.5 z-[5] w-5 bg-linear-to-l from-text/10 to-transparent transition-opacity duration-150",
          edges.right ? "opacity-100" : "opacity-0",
        )}
      />
      {hasOverflow ? (
        <p id={hintId} className="sr-only">
          {t("scrollHint")}
        </p>
      ) : null}
    </div>
  );
}
