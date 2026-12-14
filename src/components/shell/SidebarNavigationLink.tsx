"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
} from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { guardedNavigate, registerLinkNavigation } from "@/lib/navigationGuard";

/** Warm sidebar destinations on pointer, focus, or touch intent instead of
 * triggering eager viewport prefetches across every visible menu item on cold
 * load. Callers that pass an explicit `prefetch` value keep direct control.
 *
 * `navigate` replaces the Link's own push for a plain click (the mobile
 * drawer): the shell first consumes the drawer's history entry, then routes.
 * Closing the drawer in the same click would traverse while the push is
 * pending, and Next's restore of the origin would cancel it. Modified clicks
 * keep native behavior; the unsaved-work guard requests the same transition.
 */
export function SidebarNavigationLink({
  prefetch,
  navigate,
  onNavigate,
  onPointerEnter,
  onFocus,
  onTouchStart,
  ref,
  ...props
}: ComponentProps<typeof Link> & {
  readonly navigate?: (() => void) | undefined;
}) {
  const router = useRouter();
  const prefetched = useRef<Set<string> | null>(null);
  const latest = useRef(navigate);
  useLayoutEffect(() => {
    latest.current = navigate;
  });
  const handoff = navigate !== undefined;
  const transition = useCallback(() => latest.current?.(), []);
  const attach = useCallback(
    (node: HTMLAnchorElement | null) => {
      const release =
        node !== null && handoff
          ? registerLinkNavigation(node, transition)
          : undefined;
      const cleanup = typeof ref === "function" ? ref(node) : undefined;
      if (ref && typeof ref !== "function") ref.current = node;
      return () => {
        release?.();
        if (typeof ref === "function") {
          if (typeof cleanup === "function") cleanup();
          else ref(null);
        } else if (ref) ref.current = null;
      };
    },
    [handoff, ref, transition],
  );
  const { href, locale } = props;
  const warm = useCallback(() => {
    if (prefetch !== undefined || typeof href !== "string") return;
    if (typeof router.prefetch !== "function") return;
    const key = `${locale ?? ""}\0${href}`;
    let seen = prefetched.current;
    if (seen === null) {
      seen = new Set();
      prefetched.current = seen;
    }
    if (seen.has(key)) return;
    seen.add(key);
    if (locale === undefined) router.prefetch(href);
    else router.prefetch(href, { locale });
  }, [href, locale, prefetch, router]);

  return (
    <Link
      {...props}
      ref={attach}
      prefetch={prefetch ?? false}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        warm();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        warm();
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        warm();
      }}
      onNavigate={(event) => {
        let cancelled = false;
        onNavigate?.({
          preventDefault: () => {
            cancelled = true;
            event.preventDefault();
          },
        });
        if (cancelled || !handoff) return;
        event.preventDefault();
        guardedNavigate(transition);
      }}
    />
  );
}
