"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

const pageOf = (id: string | undefined) =>
  id === undefined ? null : document.getElementById(id);

/**
 * A strip above the page takes room as it comes and gives it back as it goes.
 * The page is scrolled by as much, so that what somebody is about to tap stays
 * under the finger. A page that is too short to scroll gets the room for it
 * below its end, as long as the strip is there.
 */
export function useStillPage(pageId: string | undefined, shown: boolean) {
  const strip = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  // Where the page was before the browser moved it: with less to scroll, it
  // does so on its own.
  const top = useRef(0);

  // After every change: other words may take another line.
  useLayoutEffect(() => {
    const now = shown ? (strip.current?.offsetHeight ?? 0) : 0;
    const before = height.current;
    const page = pageOf(pageId);
    if (now === before || !page) return;
    height.current = now;
    // The map does not scroll, and a phone on its side scrolls everything.
    if (!/auto|scroll/.test(getComputedStyle(page).overflowY)) return;
    const wanted = Math.max(
      0,
      (before ? top.current : page.scrollTop) + now - before,
    );
    const { style, clientHeight } = page;
    style.removeProperty("padding-bottom");
    if (now) {
      const own = parseFloat(getComputedStyle(page).paddingBottom) || 0;
      // So much is added that its end is seen: a short page tells no height.
      style.paddingBottom = `${own + clientHeight}px`;
      const missing = wanted + 2 * clientHeight - page.scrollHeight;
      if (missing > 0) style.paddingBottom = `${own + missing}px`;
      else style.removeProperty("padding-bottom");
    }
    page.scrollTop = wanted;
    top.current = page.scrollTop;
  });

  useEffect(() => {
    const page = pageOf(pageId);
    if (!shown || !page) return;
    const remember = () => (top.current = page.scrollTop);
    page.addEventListener("scroll", remember, { passive: true });
    return () => page.removeEventListener("scroll", remember);
  }, [pageId, shown]);
  return strip;
}
