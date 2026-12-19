import { useMediaQuery } from "./useMediaQuery";

const MOBILE_BREAKPOINT = 1024;

const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

export function useIsMobile() {
  return useMediaQuery(QUERY);
}

/** The same breakpoint outside React, such as to skip a desktop-only download. */
export function isMobileViewport(): boolean {
  return window.matchMedia(QUERY).matches;
}
