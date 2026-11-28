"use client";

import { useSyncExternalStore } from "react";
import { plannerReturnPath } from "@/lib/auth/returnPath";

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

/** The server sees the path and query. Only the browser can restore its fragment. */
export function useContinuationFragment(
  destination: string | undefined,
  locale: string,
  surface: "sign-in" | "organization",
) {
  const fragment = useSyncExternalStore(
    subscribe,
    () => {
      if (!destination || destination.includes("#")) return "";
      const { pathname, search, hash } = window.location;
      if (surface === "organization")
        return `${pathname}${search}` === destination ? hash : "";
      if (pathname !== `/${locale}/sign-in`) return "";
      // A direct document redirect leaves the protected URL's hash at sign-in.
      const returns = new URLSearchParams(search).getAll("returnTo");
      return returns.length === 1 && returns[0] === destination ? hash : "";
    },
    () => "",
  );
  return fragment
    ? (plannerReturnPath(`${destination}${fragment}`, locale) ?? destination)
    : destination;
}
