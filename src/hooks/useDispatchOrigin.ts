"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

function currentOrigin(includeForeground: boolean) {
  const url = new URL(window.location.href);
  if (!includeForeground) {
    const state = window.history.state;
    for (const key of Array.from(url.searchParams.keys())) {
      const scope: unknown = state?.[`${key}Origin`];
      if (
        key.startsWith("overlay") &&
        typeof scope === "string" &&
        scope.startsWith("foreground:")
      ) {
        url.searchParams.delete(key);
      }
    }
  }
  // Serialize both branches the same way, even if removing a query entry
  // normalized escapes or turned an encoded space into a plus sign.
  return JSON.stringify([
    url.origin,
    url.pathname,
    url.searchParams.toString(),
    url.hash,
  ]);
}

/** A delayed route change belongs to the live actor and exact starting page.
 * An owned modal marker is allowed to disappear during a foreground dispatch. */
export function useDispatchOrigin(actor: string | null | undefined) {
  const latest = useRef(actor);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    latest.current = actor;
  }, [actor]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    function capture(includeForeground = true) {
      const origin = currentOrigin(includeForeground);
      return () =>
        !!actor &&
        mounted.current &&
        latest.current === actor &&
        currentOrigin(includeForeground) === origin;
    },
    [actor],
  );
}
