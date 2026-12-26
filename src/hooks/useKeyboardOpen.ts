"use client";

import { useEffect, useState } from "react";

/** Browser toolbars come and go by less than this; a keyboard takes more. */
const KEYBOARD_MIN_HEIGHT = 120;

const NOT_TYPED = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTyping(element: Element | null): boolean {
  if (element instanceof HTMLInputElement) return !NOT_TYPED.has(element.type);
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/**
 * True while the on-screen keyboard is up: a text field has focus and the
 * visible part of the page has lost the height a keyboard takes. No browser
 * says so directly. False where the page cannot be measured.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // Zooming in is not a keyboard.
    const height = () => viewport.height * viewport.scale;
    let width = window.innerWidth;
    let tallest = height();
    const update = () => {
      // Turning the phone changes the full height.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, height());
      setOpen(
        tallest - height() > KEYBOARD_MIN_HEIGHT &&
          isTyping(document.activeElement),
      );
    };
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);
  return open;
}
