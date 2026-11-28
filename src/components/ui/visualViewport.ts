"use client";

import { useEffect } from "react";

/**
 * Chromium's on-screen keyboard shrinks the visual viewport, not the layout
 * viewport that fixed Dialog/Sheet surfaces are sized against. While any
 * foreground content is mounted this publishes the visible box as
 * `--visual-top`, `--visual-height` and `--visual-bottom` on the root (and
 * `data-visual-keyboard` for bounds that apply only then) so the surface
 * fits above the keyboard. Nothing is published, and nothing is scrolled, while
 * the viewport is uncovered or pinch-zoomed, so browser zoom and panning stay
 * in charge.
 */
let owners = 0;
let stop: (() => void) | undefined;

/**
 * Set by DialogContent/SheetContent after the caller's props, so a caller
 * that overrides `data-slot` (the mobile sidebar) cannot remove it.
 */
export const FOREGROUND_CONTENT = "data-foreground-content";

/**
 * Scroll a focused control inside a foreground surface fully into view.
 * `surface` is the content element itself when known (its focus handler).
 */
export function revealFocused(
  target: EventTarget | null,
  surface?: Element | null,
) {
  if (!(target instanceof HTMLElement)) return;
  const inside = surface
    ? surface.contains(target)
    : target.closest(`[${FOREGROUND_CONTENT}]`) !== null;
  if (inside) target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/**
 * A surface's own animation or transition can still move it after the
 * resize-time reveal; reveal once more when it ends, but only while the
 * keyboard is covering the viewport (never during pinch zoom).
 */
export function revealWhenSettled(event: {
  readonly target: EventTarget;
  readonly currentTarget: Element;
}) {
  if (
    event.target === event.currentTarget &&
    document.documentElement.hasAttribute("data-visual-keyboard")
  )
    revealFocused(document.activeElement, event.currentTarget);
}

function keyboardCovers(viewport: VisualViewport) {
  return (
    Math.abs(viewport.scale - 1) < 0.01 &&
    window.innerHeight - viewport.height > 1
  );
}

function start() {
  const viewport = window.visualViewport;
  if (!viewport) return undefined;
  const root = document.documentElement;
  let frame = 0;
  const clear = () => {
    root.removeAttribute("data-visual-keyboard");
    for (const name of ["--visual-top", "--visual-height", "--visual-bottom"])
      root.style.removeProperty(name);
  };
  const place = () => {
    if (!keyboardCovers(viewport)) return clear();
    const bottom = window.innerHeight - viewport.offsetTop - viewport.height;
    root.setAttribute("data-visual-keyboard", "");
    root.style.setProperty("--visual-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--visual-height", `${viewport.height}px`);
    root.style.setProperty("--visual-bottom", `${Math.max(0, bottom)}px`);
  };
  const resize = () => {
    place();
    cancelAnimationFrame(frame);
    // Re-check when the frame runs: a zoom or reset in between must not scroll.
    frame = requestAnimationFrame(() => {
      if (keyboardCovers(viewport)) revealFocused(document.activeElement);
    });
  };
  place();
  viewport.addEventListener("resize", resize);
  // Panning moves the visible box without resizing; it must not re-reveal.
  viewport.addEventListener("scroll", place);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", resize);
    viewport.removeEventListener("scroll", place);
    clear();
  };
}

/**
 * Rendered inside Radix Content, so it exists exactly while that foreground is
 * present (including its exit animation), not while a closed wrapper is kept
 * mounted by its caller. Overlapping surfaces share one subscription.
 */
export function VisualViewportOwner() {
  useEffect(() => {
    if (owners++ === 0) stop = start();
    return () => {
      if (--owners === 0) {
        stop?.();
        stop = undefined;
      }
    };
  }, []);
  return null;
}
