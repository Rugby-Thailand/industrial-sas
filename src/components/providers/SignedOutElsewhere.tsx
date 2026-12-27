"use client";

import { useClerk } from "@clerk/nextjs";
import { useEffect } from "react";

import {
  isEndedSession,
  watchEndedSessions,
} from "@/lib/browser/endedSessions";

/** With bars but no connection nothing tells when it is back. */
export const ASK_AGAIN_MS = 5_000;

/**
 * Somebody signed out in another tab. Clerk is asked whether that is so: then
 * it signs this tab out and removes the cookies, which this tab would write
 * back otherwise. Without an answer the page stays, and Clerk is asked again.
 */
export function SignedOutElsewhere() {
  const clerk = useClerk();
  useEffect(() => {
    let asking = false;
    let again: number | undefined;
    const look = () => {
      const id = clerk.session?.id;
      // The one of `useClerk` does not tell whether there was an answer.
      const loaded = window.Clerk;
      if (asking || !loaded || !id || !isEndedSession(id)) return;
      asking = true;
      window.clearTimeout(again);
      loaded
        .handleUnauthenticated()
        .catch(() => {
          again = window.setTimeout(look, ASK_AGAIN_MS);
        })
        .finally(() => {
          asking = false;
        });
    };
    const stop = watchEndedSessions(look);
    // This tab may have been loading its session when the other one ended it.
    const unlisten = clerk.addListener(look);
    return () => {
      stop();
      unlisten();
      window.clearTimeout(again);
    };
  }, [clerk]);
  return null;
}
