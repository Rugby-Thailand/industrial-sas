"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Find = () => HTMLElement | null | undefined;

/**
 * Focus an element once the next render is on screen. A change that disables
 * or removes the focused control (↑ at the top, Hide, Delete) would otherwise
 * drop focus to the page. A request renders by itself, so one made after an
 * `await` still lands.
 */
export function useFocusAfter() {
  const next = useRef<Find | null>(null);
  const [, rerender] = useState(0);
  useEffect(() => {
    const find = next.current;
    if (find === null) return;
    next.current = null;
    find()?.focus();
  });
  return useCallback((find: Find) => {
    next.current = find;
    rerender((count) => count + 1);
  }, []);
}

/**
 * Run `then` once `node` has left the page and its own focus return (a
 * dialog's, a task after unmount) has run. Returns a cancel.
 */
export function afterRemoval(node: Element, then: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(() => {
    if (node.isConnected) return;
    observer.disconnect();
    timer = setTimeout(then);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}
