"use client";

import { useLinkStatus } from "next/link";
import { usePathname, useRouter as useAppRouter } from "next/navigation";
import { useLocale } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  getPathname,
  Link as BaseLink,
  useRouter as useBaseRouter,
} from "./navigationBase";
import { useNavigationProgress } from "@/components/system/NavigationProgress";
import { traverseBack } from "@/lib/navigationGuard";

function targetsCurrentPath(
  href: ComponentProps<typeof BaseLink>["href"],
  locale: Parameters<typeof getPathname>[0]["locale"],
  pathname: string | null,
  currentLocale: string,
) {
  if (pathname === null) return false;
  // A query- or hash-only object keeps the current route unless it switches
  // locale. `pathname` already carries the locale prefix, so it cannot be
  // passed back through getPathname.
  if (typeof href !== "string" && href.pathname == null)
    return locale === currentLocale;
  const destination = getPathname({
    href: typeof href === "string" ? href : (href.pathname ?? ""),
    locale,
  });
  // Resolve relative, query-only, and fragment hrefs without a browser global
  // so this comparison also works during server rendering.
  return (
    new URL(destination, `https://navigation.invalid${pathname}`).pathname ===
    pathname
  );
}

function LinkProgress({ href, locale }: ComponentProps<typeof BaseLink>) {
  const { pending } = useLinkStatus();
  const currentLocale = useLocale();
  const pathname = usePathname();
  const changesPath = !targetsCurrentPath(
    href,
    locale ?? currentLocale,
    pathname,
    currentLocale,
  );
  const navigation = useNavigationProgress();
  const id = useId();
  useLayoutEffect(() => {
    navigation?.report(id, pending && changesPath);
    return () => navigation?.report(id, false);
  }, [navigation, id, pending, changesPath]);
  return null;
}

const PrefetchContext = createContext<((href: string) => void) | null>(null);

/** Lets every shared Link warm its route through the app router. Links
 * rendered without it, such as in isolated tests, never prefetch. */
export function IntentPrefetchProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const router = useAppRouter();
  const prefetch = useCallback(
    (href: string) => router.prefetch(href),
    [router],
  );
  return <PrefetchContext value={prefetch}>{children}</PrefetchContext>;
}

/**
 * Dynamic routes return only the shell and skeleton to a prefetch, yet each
 * one costs a server call, so links warm their route on pointer, focus, or
 * touch intent instead of on entering the viewport. A caller's explicit
 * `prefetch` keeps direct control. Only absolute local string hrefs warm.
 */
function useIntentPrefetch({
  href,
  locale,
  prefetch: explicit,
}: ComponentProps<typeof BaseLink>) {
  const prefetch = useContext(PrefetchContext);
  const currentLocale = useLocale();
  const warmed = useRef<string | null>(null);
  return () => {
    if (
      explicit !== undefined ||
      prefetch === null ||
      typeof href !== "string" ||
      !href.startsWith("/")
    )
      return;
    const target = getPathname({ href, locale: locale ?? currentLocale });
    if (warmed.current === target) return;
    warmed.current = target;
    prefetch(target);
  };
}

export function Link({
  children,
  onNavigate,
  prefetch,
  onPointerEnter,
  onFocus,
  onTouchStart,
  ...props
}: ComponentProps<typeof BaseLink>) {
  const navigation = useNavigationProgress();
  const warm = useIntentPrefetch({ ...props, prefetch });
  return (
    <BaseLink
      {...props}
      // `null` is an explicit request for Next's automatic prefetch.
      prefetch={prefetch === undefined ? false : prefetch}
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
        if (!cancelled) navigation?.prepare(props.replace ? "replace" : "push");
      }}
    >
      {children}
      <LinkProgress href={props.href} locale={props.locale} />
    </BaseLink>
  );
}

export function useRouter() {
  const router = useBaseRouter();
  const navigation = useNavigationProgress();
  const locale = useLocale();
  const pathname = usePathname();
  return useMemo(() => {
    if (!navigation) return router;
    return {
      ...router,
      back: () => {
        // Start feedback only when the draft owner permits the departure.
        // Foreground Back is consumed before the router facade is reached.
        traverseBack(navigation.back);
      },
      push: (...args: Parameters<typeof router.push>) => {
        navigation.prepare("push");
        if (
          targetsCurrentPath(
            args[0],
            args[1]?.locale ?? locale,
            pathname,
            locale,
          )
        )
          router.push(...args);
        else navigation.run(() => router.push(...args));
      },
      replace: (...args: Parameters<typeof router.replace>) => {
        navigation.prepare("replace");
        if (
          targetsCurrentPath(
            args[0],
            args[1]?.locale ?? locale,
            pathname,
            locale,
          )
        )
          router.replace(...args);
        else navigation.run(() => router.replace(...args));
      },
    };
  }, [router, navigation, locale, pathname]);
}
