"use client";

import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { Suspense, useSyncExternalStore, type ReactNode } from "react";

import { Link, usePathname } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { plannerReturnPath } from "@/lib/auth/returnPath";

interface PublicInfoLinkProps {
  readonly href: "/about" | "/privacy" | "/terms" | "/sign-in";
  readonly children: ReactNode;
  readonly className?: string;
  readonly locale?: AppLocale;
  readonly hash?: string;
  /** Sign-in already validated this destination on the server. */
  readonly returnTo?: string | null | undefined;
}

function withReturnPath(
  path: PublicInfoLinkProps["href"],
  returnTo: string | undefined,
  hash = "",
) {
  const search = returnTo ? `?${new URLSearchParams({ returnTo })}` : "";
  return `${path}${search}${hash}`;
}

function CurrentPublicInfoLink({
  href,
  hash,
  ...props
}: Omit<PublicInfoLinkProps, "returnTo">) {
  const locale = useLocale();
  const values = useSearchParams().getAll("returnTo");
  const returnTo =
    values.length === 1 ? plannerReturnPath(values[0], locale) : undefined;
  return <Link href={withReturnPath(href, returnTo, hash)} {...props} />;
}

export function PublicInfoLink({
  href,
  returnTo,
  hash,
  ...props
}: PublicInfoLinkProps) {
  if (returnTo !== undefined)
    return (
      <Link
        href={withReturnPath(href, returnTo ?? undefined, hash)}
        {...props}
      />
    );

  // Public articles stay statically rendered, including crawlable canonical
  // links. Only the link needs the current query after hydration.
  return (
    <Suspense fallback={<Link href={href} {...props} />}>
      <CurrentPublicInfoLink
        href={href}
        {...(hash === undefined ? {} : { hash })}
        {...props}
      />
    </Suspense>
  );
}

function subscribeToArticleAnchor(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

function articleAnchor() {
  return /^#[a-z]+(?:-[a-z]+)*$/.test(window.location.hash)
    ? window.location.hash
    : "";
}

function CurrentPublicLanguageLink() {
  const current = useLocale();
  const locale = current === "th" ? "en" : "th";
  const pathname = usePathname();
  const hash = useSyncExternalStore(
    subscribeToArticleAnchor,
    articleAnchor,
    () => "",
  );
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
      hash={hash}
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
