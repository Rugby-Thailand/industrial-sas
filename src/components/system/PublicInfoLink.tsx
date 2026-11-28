"use client";

import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { Suspense, type ReactNode } from "react";

import { Link, usePathname } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { plannerReturnPath } from "@/lib/auth/returnPath";

interface PublicInfoLinkProps {
  readonly href: "/about" | "/privacy" | "/terms" | "/sign-in";
  readonly children: ReactNode;
  readonly className?: string;
  readonly locale?: AppLocale;
  /** Sign-in already validated this destination on the server. */
  readonly returnTo?: string | null | undefined;
}

function withReturnPath(
  path: PublicInfoLinkProps["href"],
  returnTo: string | undefined,
) {
  return returnTo ? `${path}?${new URLSearchParams({ returnTo })}` : path;
}

function CurrentPublicInfoLink({
  href,
  ...props
}: Omit<PublicInfoLinkProps, "returnTo">) {
  const locale = useLocale();
  const values = useSearchParams().getAll("returnTo");
  const returnTo =
    values.length === 1 ? plannerReturnPath(values[0], locale) : undefined;
  return <Link href={withReturnPath(href, returnTo)} {...props} />;
}

export function PublicInfoLink({
  href,
  returnTo,
  ...props
}: PublicInfoLinkProps) {
  if (returnTo !== undefined)
    return (
      <Link href={withReturnPath(href, returnTo ?? undefined)} {...props} />
    );

  // Public articles stay statically rendered, including crawlable canonical
  // links. Only the link needs the current query after hydration.
  return (
    <Suspense fallback={<Link href={href} {...props} />}>
      <CurrentPublicInfoLink href={href} {...props} />
    </Suspense>
  );
}

function CurrentPublicLanguageLink() {
  const current = useLocale();
  const locale = current === "th" ? "en" : "th";
  const pathname = usePathname();
  const values = useSearchParams().getAll("returnTo");
  const currentReturn =
    values.length === 1 ? plannerReturnPath(values[0], current) : undefined;
  const href =
    pathname === "/privacy" || pathname === "/terms" ? pathname : "/about";
  // The accepted intent is already scoped to this locale and a known route.
  const returnTo = currentReturn
    ? plannerReturnPath(
        `/${locale}${currentReturn.slice(current.length + 1)}`,
        locale,
      )
    : undefined;
  return (
    <PublicInfoLink
      href={href}
      locale={locale}
      returnTo={returnTo ?? null}
      className="inline-flex min-h-touch items-center px-1 underline-offset-4 hover:underline"
    >
      <span lang={locale}>{locale === "th" ? "ไทย" : "English"}</span>
    </PublicInfoLink>
  );
}

export function PublicLanguageLink() {
  return (
    <Suspense fallback={null}>
      <CurrentPublicLanguageLink />
    </Suspense>
  );
}
