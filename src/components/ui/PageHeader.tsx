"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useRowArrival } from "./rowTravel";
import { hasHeaderContent } from "./hasHeaderContent";
import { InfoDialog } from "./InfoDialog";
import { PageBackButton } from "./PageBackButton";
import { PageBreadcrumbs, type Crumb } from "./PageBreadcrumbs";

export function PageHeader({
  title,
  helpText,
  meta,
  leading,
  children,
  compact = false,
  breadcrumbs,
  showBack = true,
  backFallbackHref,
  backPending = false,
}: {
  readonly title: string;
  /** Reference description kept behind the header's ⓘ popup, never printed under the title. */
  readonly helpText?: ReactNode;
  /** Short identifying facts under the title, such as a record code and status. */
  readonly meta?: ReactNode;
  /** A picture before the title, such as the person the page is about. */
  readonly leading?: ReactNode;
  readonly children?: ReactNode;
  /** Keep brief context beside a short page title, at 20 px, on narrow screens. */
  readonly compact?: boolean;
  /** Pages above this one; top-level (sidebar) pages pass none. */
  readonly breadcrumbs?: readonly Crumb[];
  /** Pages outside the app shell (sign-in) have nowhere to go back to. */
  readonly showBack?: boolean;
  /**
   * Where Back goes when the page was opened directly. Defaults to the last
   * safe breadcrumb. `null` hides Back on a directly opened page.
   */
  readonly backFallbackHref?: string | null;
  /** The fallback is still being resolved (e.g. access loading). */
  readonly backPending?: boolean;
}) {
  const heading = useRowArrival(title);
  const hasHelp = hasHeaderContent(helpText);
  const hasMeta = hasHeaderContent(meta);
  return (
    <header className={cn("space-y-1.5", compact ? "mb-2.5" : "mb-3")}>
      {breadcrumbs?.length ? (
        <PageBreadcrumbs trail={breadcrumbs} current={title} />
      ) : null}
      <div
        className={cn(
          "flex flex-wrap justify-between gap-x-3 gap-y-1.5",
          compact ? "items-center" : "items-start",
        )}
      >
        <div
          className={cn(
            "min-w-0 flex-1",
            compact
              ? "basis-24"
              : hasMeta
                ? "basis-64"
                : hasHelp
                  ? "basis-56"
                  : "basis-40",
          )}
        >
          <div className="flex min-h-button items-center gap-1 dense:min-h-control">
            {showBack ? (
              <PageBackButton
                fallbackHref={
                  backFallbackHref === undefined
                    ? (breadcrumbs?.at(-1)?.href ?? null)
                    : backFallbackHref
                }
                pending={backPending}
              />
            ) : null}
            {leading}
            <h1
              ref={heading}
              className={cn(
                "min-w-0 font-semibold tracking-tight break-words text-text sm:text-2xl",
                compact ? "text-xl leading-7" : "text-[22px] leading-8",
              )}
            >
              {title}
            </h1>
            {hasHelp ? <PageHelp title={title} description={helpText} /> : null}
          </div>
          {hasMeta ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {meta}
            </div>
          ) : null}
        </div>
        {children ? (
          <div className="flex max-w-full flex-wrap items-center gap-2">
            {children}
          </div>
        ) : null}
      </div>
    </header>
  );
}

function PageHelp({
  title,
  description,
}: {
  title: string;
  description: ReactNode;
}) {
  const t = useTranslations("App");
  return (
    <InfoDialog label={t("aboutPage")} title={title}>
      {description}
    </InfoDialog>
  );
}
