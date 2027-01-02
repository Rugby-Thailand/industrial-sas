"use client";

import { useEffect, type RefObject } from "react";

/** Toolbars of a browser come and go by less; a keyboard takes more. */
const KEYBOARD_PX = 120;

/**
 * A phone's keyboard lies over the page and does not make it shorter. While it
 * is open, the chat takes just the part that can be seen, so the newest
 * message and the answer box stay above it.
 */
export function useAboveKeyboard(
  chatRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = chatRef.current;
    if (!active || !viewport || !element) return;
    const { style } = element;
    const fit = () => {
      const page = document.documentElement.clientHeight;
      // Somebody who zooms in looks at a part of the page too.
      const covered =
        viewport.scale <= 1.01 && page - viewport.height > KEYBOARD_PX;
      style.position = covered ? "fixed" : "";
      style.insetInline = covered ? "0" : "";
      style.top = covered ? `${viewport.offsetTop}px` : "";
      style.height = covered ? `${viewport.height}px` : "";
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      for (const name of ["position", "inset-inline", "top", "height"])
        style.removeProperty(name);
    };
  }, [chatRef, active]);
}
