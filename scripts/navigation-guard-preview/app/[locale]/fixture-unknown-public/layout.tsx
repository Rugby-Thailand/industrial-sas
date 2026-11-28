import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";

// The app's proxy supplies the request locale to its not-found render; this
// fixture app has no proxy, so the segment states it for its boundary.
export default async function UnknownLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={await getMessages({ locale })}
    >
      {children}
    </NextIntlClientProvider>
  );
}
