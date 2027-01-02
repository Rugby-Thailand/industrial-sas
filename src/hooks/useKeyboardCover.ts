"use client";

import { useSyncExternalStore } from "react";

/** Browser toolbars come and go by less than this; a keyboard takes more. */
const KEYBOARD_MIN_HEIGHT = 120;

function subscribe(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", onChange);
  // A phone moves the page up under the keyboard to show the field.
  viewport?.addEventListener("scroll", onChange);
  return () => {
    viewport?.removeEventListener("resize", onChange);
    viewport?.removeEventListener("scroll", onChange);
  };
}

function covered() {
  const viewport = window.visualViewport;
  // Zooming in also shows less of the page, and is not a keyboard.
  if (!viewport || viewport.scale > 1.01) return 0;
  const height = Math.round(
    window.innerHeight - viewport.height - viewport.offsetTop,
  );
  return height > KEYBOARD_MIN_HEIGHT ? height : 0;
}

/**
 * How many pixels at the bottom of the page are under the phone's keyboard.
 * The keyboard lies over the page there instead of making it smaller, so what
 * is fixed to the bottom, such as Save, has to move up by this much.
 * `useKeyboardOpen` only says whether somebody types.
 */
export const useKeyboardCover = (): number =>
  useSyncExternalStore(subscribe, covered, () => 0);
