"use client";

import { useEffect } from "react";

/**
 * Chromium's on-screen keyboard shrinks the visual viewport, not the layout
 * viewport that fixed Dialog/Sheet surfaces are sized against. While a
 * foreground is open this publishes the visible box as `--visual-top` and
 * `--visual-height` on the root so the surface fits above the keyboard. The
 * variables are cleared when nothing is covered and during pinch zoom, which
 * keeps the browser's own zoom and panning in charge.
 */
let users = 0;
let stop: (() => void) | undefined;

const FOREGROUND = '[data-slot="dialog-content"], [data-slot="sheet-content"]';

/** Scroll a focused control inside a foreground surface fully into view. */
export function revealFocused(target: EventTarget | null) {
  if (target instanceof HTMLElement && target.closest(FOREGROUND))
    target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

function start() {
  const viewport = window.visualViewport;
  if (!viewport) return undefined;
  const root = document.documentElement.style;
  let frame = 0;
  const place = () => {
    const covered =
      Math.abs(viewport.scale - 1) < 0.01 &&
      window.innerHeight - viewport.height > 1;
    if (covered) {
      root.setProperty("--visual-top", `${viewport.offsetTop}px`);
      root.setProperty("--visual-height", `${viewport.height}px`);
    } else {
      root.removeProperty("--visual-top");
      root.removeProperty("--visual-height");
    }
  };
  const resize = () => {
    place();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => revealFocused(document.activeElement));
  };
  place();
  viewport.addEventListener("resize", resize);
  // Panning moves the visible box without resizing; it must not re-reveal.
  viewport.addEventListener("scroll", place);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", resize);
    viewport.removeEventListener("scroll", place);
    root.removeProperty("--visual-top");
    root.removeProperty("--visual-height");
  };
}

export function useVisualViewportBox() {
  useEffect(() => {
    if (users++ === 0) stop = start();
    return () => {
      if (--users === 0) {
        stop?.();
        stop = undefined;
      }
    };
  }, []);
}
