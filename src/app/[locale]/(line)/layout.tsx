import { setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { OpenInBrowser } from "@/features/staffLine/OpenInBrowser";
import {
  externalBrowserHref,
  isLineInAppBrowser,
} from "@/features/staffLine/staffLineShared";
import { RouteMessages } from "@/i18n/RouteMessages";
import { readAppAccess } from "@/lib/auth/appAccess";
import { plannerReturnPath, RETURN_PATH_HEADER } from "@/lib/auth/returnPath";

/**
 * Pages LINE opens on a phone: signed in, no app chrome. An organization is
 * not required here; the page picks one itself.
 */
export default async function LineLayout({
  children,
  params,
}: {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  let content = children;
  if ((await readAppAccess()) === "SIGN_IN") {
    const request = await headers();
    const returnTo = plannerReturnPath(request.get(RETURN_PATH_HEADER), locale);
    const signIn = `/${locale}/sign-in${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`;
    if (!returnTo || !isLineInAppBrowser(request.get("user-agent")))
      redirect(signIn);
    content = (
      <OpenInBrowser
        externalHref={externalBrowserHref(returnTo)}
        signInHref={signIn}
      />
    );
  }
  return (
    <RouteMessages scope="(line)" locale={locale}>
      <main className="mx-auto min-h-dvh w-full max-w-md px-4 py-6">
        {content}
      </main>
    </RouteMessages>
  );
}
