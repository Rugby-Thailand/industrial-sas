"use client";

import { ClerkProvider } from "@clerk/nextjs";
import { useLocale } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import type { AppLocale } from "@/i18n/routing";
import { resolveClerkPublishableKey } from "@/lib/clerkConfiguration";

import { useAppEnvironment } from "./EnvironmentProvider";
import { SignedOutElsewhere } from "./SignedOutElsewhere";

type ClerkLocalization = NonNullable<
  ComponentProps<typeof ClerkProvider>["localization"]
>;

function loadClerkLocalization(locale: AppLocale): Promise<ClerkLocalization> {
  return locale === "en"
    ? import("@clerk/localizations/en-US").then((module) => module.enUS)
    : import("@clerk/localizations/th-TH").then((module) => module.thTH);
}

const ClerkUiRequest = createContext<() => void>(() => undefined);

/**
 * Clerk's own screens (sign-in, organization choice, the account profile,
 * reverification) follow the page language. App pages do not show them at
 * start, so the active locale's catalogue loads only once one asks for it,
 * and the root bundle never ships either dictionary.
 */
function useClerkLocalization(enabled: boolean) {
  const locale = useLocale() as AppLocale;
  const [requested, setRequested] = useState(false);
  const [loaded, setLoaded] = useState<{
    readonly locale: AppLocale;
    readonly catalogue: ClerkLocalization;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !requested) return;
    let active = true;
    void loadClerkLocalization(locale)
      .then((catalogue) => {
        if (active) setLoaded({ locale, catalogue });
      })
      .catch(() => {
        // Clerk keeps its English labels if the locale chunk fails to load.
      });
    return () => {
      active = false;
    };
  }, [enabled, requested, locale]);

  const request = useCallback(() => setRequested(true), []);
  const localization = loaded?.locale === locale ? loaded.catalogue : undefined;
  return { localization, request };
}

/** Request the active translation catalogue before showing a Clerk screen. */
export function usePrepareClerkUi(): () => void {
  return useContext(ClerkUiRequest);
}

/** Rendered by a screen that shows Clerk's UI, such as sign-in. */
export function ClerkUiNeeded() {
  const prepare = usePrepareClerkUi();
  useEffect(() => prepare(), [prepare]);
  return null;
}

export function IdentityProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const environment = useAppEnvironment();
  const publishableKey = resolveClerkPublishableKey(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  );
  const enabled =
    environment.identityConfigured && publishableKey !== undefined;
  const { localization, request } = useClerkLocalization(enabled);
  if (!enabled || !publishableKey) return <>{children}</>;

  // Never pass `prefetchUI={false}`: Clerk then loads without any UI, for good,
  // and sign-in and every other Clerk screen throws instead of opening.
  return (
    <ClerkProvider
      publishableKey={publishableKey}
      {...(localization === undefined ? {} : { localization })}
    >
      <SignedOutElsewhere />
      <ClerkUiRequest.Provider value={request}>
        {children}
      </ClerkUiRequest.Provider>
    </ClerkProvider>
  );
}
