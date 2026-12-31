import type { Metadata, Viewport } from "next";
import { Geist, Noto_Sans_Thai } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";
import { preconnect } from "react-dom";
import type { ReactNode } from "react";

import { PAGE_SCRIPT } from "@/features/customerQuotation";
import { pickMessages, QUOTATION_PAGE_NAMESPACES } from "@/i18n/clientMessages";
import { resolveHttpOrigin } from "@/lib/clerkConfiguration";
import { currentAppEnvironment } from "@/lib/environment";
import { localeOf, quotationPages, type QuotationParams } from "./locale";

import "../../globals.css";

/** The fonts of the app, so the customer has the same paper as we have. */
const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});
const notoSansThai = Noto_Sans_Thai({
  subsets: ["thai"],
  variable: "--font-noto-sans-thai",
  display: "swap",
});

/** Any other address is an unknown page of the app. */
export const dynamicParams = false;
export const generateStaticParams = quotationPages;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

export async function generateMetadata(
  props: QuotationParams,
): Promise<Metadata> {
  const t = await getTranslations({
    locale: await localeOf(props),
    namespace: "QuotationPage",
  });
  return {
    title: t("title"),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
    // A phone makes links of what looks like a telephone number, such as a
    // tax number, and draws them blue on the paper.
    formatDetection: { telephone: false, address: false, email: false },
  };
}

/**
 * A root layout of its own, like the driver's: customers open it on their own
 * phones. It holds no session, no shell, no menu and no analytics.
 */
export default async function QuotationLayout({
  children,
  params,
}: QuotationParams & { readonly children: ReactNode }) {
  const locale = await localeOf({ params });
  setRequestLocale(locale);
  const convex = resolveHttpOrigin(currentAppEnvironment().convexUrl);
  if (convex) preconnect(convex, { crossOrigin: "anonymous" });
  return (
    <html
      lang={locale}
      className={`${geist.variable} ${notoSansThai.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: PAGE_SCRIPT }} />
      </head>
      <body className="bg-surface text-text antialiased lg:bg-canvas print:bg-white">
        <NextIntlClientProvider
          messages={pickMessages(
            await getMessages(),
            QUOTATION_PAGE_NAMESPACES,
          )}
        >
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
