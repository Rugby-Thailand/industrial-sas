import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";
import { preconnect } from "react-dom";
import type { CSSProperties, ReactNode } from "react";

import { TAKE_CODE } from "@/features/driver";
import { driverMessages } from "@/i18n/clientMessages";
import { routing, type AppLocale } from "@/i18n/routing";
import { resolveHttpOrigin } from "@/lib/clerkConfiguration";
import { currentAppEnvironment } from "@/lib/environment";

import "../../globals.css";

interface Props {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}

/** Any other address is an unknown page of the app. */
export const dynamicParams = false;
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light",
};

export async function generateMetadata({
  params,
}: Omit<Props, "children">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({
    locale: locale as AppLocale,
    namespace: "PalletsFloor.driver",
  });
  return {
    title: t("title"),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}

/** The phone has fonts of its own: none has to come over a slow signal. */
const FONTS = {
  "--font-geist": "system-ui",
  "--font-geist-mono": "ui-monospace",
} as CSSProperties;

/**
 * A root layout of its own, for the one page that strangers open. It holds no
 * session, no shell, no menu and no analytics, and it is light: it is read in
 * the sun.
 */
export default async function DriverLayout({ children, params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as AppLocale);
  const convex = resolveHttpOrigin(currentAppEnvironment().convexUrl);
  if (convex) preconnect(convex, { crossOrigin: "anonymous" });
  return (
    <html lang={locale} style={FONTS}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TAKE_CODE }} />
      </head>
      <body className="bg-surface text-text antialiased">
        <NextIntlClientProvider messages={driverMessages(await getMessages())}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
