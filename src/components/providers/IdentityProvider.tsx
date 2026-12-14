"use client";

import { ClerkProvider } from "@clerk/nextjs";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import type { AppLocale } from "@/i18n/routing";
import { resolveClerkPublishableKey } from "@/lib/clerkConfiguration";

import { useAppEnvironment } from "./EnvironmentProvider";

type ClerkLocalization = NonNullable<
  ComponentProps<typeof ClerkProvider>["localization"]
>;

function loadClerkLocalization(locale: AppLocale): Promise<ClerkLocalization> {
  return locale === "en"
    ? import("@clerk/localizations/en-US").then((module) => module.enUS)
    : import("@clerk/localizations/th-TH").then((module) => module.thTH);
}

/**
 * Clerk's account controls follow the page language. Only the active locale's
 * catalogue is loaded so the root bundle never ships both dictionaries, and
 * our own messages name the account menu trigger in both languages immediately.
 */
function useClerkLocalization(enabled: boolean): ClerkLocalization {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("Navigation");
  const openMenu = t("openAccountMenu");
  const closeMenu = t("closeAccountMenu");
  const [loaded, setLoaded] = useState<{
    readonly locale: AppLocale;
    readonly catalogue: ClerkLocalization;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void loadClerkLocalization(locale)
      .then((catalogue) => {
        if (active) setLoaded({ locale, catalogue });
      })
      .catch(() => {
        // Keep the minimal fallback labels if the locale chunk fails to load.
      });
    return () => {
      active = false;
    };
  }, [enabled, locale]);

  return useMemo(() => {
    const catalogue = loaded?.locale === locale ? loaded.catalogue : undefined;
    return {
      ...catalogue,
      userButton: {
        ...catalogue?.userButton,
        action__openUserMenu: openMenu,
        action__closeUserMenu: closeMenu,
      },
    };
  }, [closeMenu, loaded, locale, openMenu]);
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
  const localization = useClerkLocalization(enabled);

  if (!enabled || !publishableKey) return <>{children}</>;

  return (
    <ClerkProvider publishableKey={publishableKey} localization={localization}>
      {children}
    </ClerkProvider>
  );
}
