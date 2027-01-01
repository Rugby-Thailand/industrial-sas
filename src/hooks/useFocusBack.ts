"use client";

import { useCallback, useRef } from "react";

/**
 * Focus goes back to the button that opened something. Give it `ref`, and call
 * `back` on closing: it also works for a button that was away meanwhile.
 */
export function useFocusBack() {
  const wanted = useRef(false);
  const button = useRef<HTMLElement | null>(null);
  const ref = useCallback((node: HTMLElement | null) => {
    button.current = node;
    if (node && wanted.current) {
      wanted.current = false;
      node.focus();
    }
  }, []);
  const back = useCallback(() => {
    if (button.current) button.current.focus();
    else wanted.current = true;
  }, []);
  return { ref, back };
}
