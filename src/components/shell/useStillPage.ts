"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

const pageOf = (id: string | undefined) =>
  id === undefined ? null : document.getElementById(id);

/**
 * A strip above the page takes room as it comes and gives it back as it goes.
 * At its start the page moves down with it, so that its title and Back are not
 * covered. Further down it is scrolled by as much, so that what somebody is
 * about to tap stays under the finger.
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
    const from = before ? top.current : page.scrollTop;
    // Scrolled by less than the strip is high, its start can still be seen.
    if (now < before || from >= now)
      page.scrollTop = Math.max(0, from + now - before);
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
