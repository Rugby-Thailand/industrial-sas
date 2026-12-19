import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Sans_Thai } from "next/font/google";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";
import { notFound } from "next/navigation";
import { preconnect, prefetchDNS } from "react-dom";
import type { ReactNode } from "react";

import { AppProviders } from "@/components/providers/AppProviders";
import { WebVitals } from "@/components/system/WebVitals";
import { pickMessages, SHELL_NAMESPACES } from "@/i18n/clientMessages";
import { IntentPrefetchProvider } from "@/i18n/navigation";
import {
  resolveClerkFrontendApiOrigin,
  resolveHttpOrigin,
} from "@/lib/clerkConfiguration";
import { currentAppEnvironment } from "@/lib/environment";
import { clerkIdentityConfigured } from "@/lib/auth/appAccess";
import { routing } from "@/i18n/routing";

import "../globals.css";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});
// Only codes and SKUs use the mono face, so it loads when first painted.
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
  preload: false,
});
/*
 * Thai is the primary language, so Thai text gets its own web face instead of
 * whatever the device has (a missing or condensed fallback broke words apart).
 * It follows Geist in `--font-sans`: Latin stays Geist, and the Thai subset's
 * unicode-range covers only Thai. One variable file serves every weight.
 */
const notoSansThai = Noto_Sans_Thai({
  subsets: ["thai"],
  variable: "--font-noto-sans-thai",
  display: "swap",
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  /*
   * No `maximumScale` and no `userScalable: false`. Pinch-zoom is how someone
   * reads a lot code in bad light, and disabling it fails WCAG 2.2 1.4.4.
   */
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "App" });

  return {
    title: t("name"),
    description: t("description"),
    applicationName: t("name"),
    manifest: "/manifest.webmanifest",

    robots: { index: false, follow: false },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const messages = await getMessages();
  const environment = {
    ...currentAppEnvironment(),
    identityConfigured: clerkIdentityConfigured(),
  };

  const preconnectOrigins = new Set<string>();
  const convexOrigin = resolveHttpOrigin(environment.convexUrl);
  if (convexOrigin) preconnectOrigins.add(convexOrigin);
  if (environment.identityConfigured) {
    const clerkOrigin = resolveClerkFrontendApiOrigin(
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
      process.env.NEXT_PUBLIC_CLERK_PROXY_URL,
    );
    if (clerkOrigin) preconnectOrigins.add(clerkOrigin);
  }
  for (const origin of preconnectOrigins) {
    preconnect(origin, { crossOrigin: "anonymous" });
    prefetchDNS(origin);
  }

  return (
    <html
      lang={locale}
      className={`${geist.variable} ${geistMono.variable} ${notoSansThai.variable}`}
      suppressHydrationWarning
    >
      <body className="bg-canvas text-text antialiased">
        <NextIntlClientProvider
          messages={pickMessages(messages, SHELL_NAMESPACES)}
        >
          <IntentPrefetchProvider>
            <AppProviders environment={environment}>
              <WebVitals />
              {children}
            </AppProviders>
          </IntentPrefetchProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
