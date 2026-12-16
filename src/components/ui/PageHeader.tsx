"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { InfoDialog } from "./InfoDialog";
import { PageBackButton } from "./PageBackButton";
import { PageBreadcrumbs, type Crumb } from "./PageBreadcrumbs";

export function PageHeader({
  title,
  helpText,
  summary,
  meta,
  children,
  compact = false,
  breadcrumbs,
  showBack = true,
  backFallbackHref,
  backPending = false,
}: {
  readonly title: string;
  /** Longer reference help remains available without crowding the page. */
  readonly helpText?: string;
  /** Concise supporting text for the current task. */
  readonly summary?: string;
  /** Short identifying facts under the title, such as a record code and status. */
  readonly meta?: ReactNode;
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
  const hasSubtext = meta !== undefined || summary !== undefined;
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
            compact ? "basis-24" : hasSubtext ? "basis-64" : "basis-40",
          )}
        >
          <div className="flex min-h-touch items-center gap-1 dense:min-h-control">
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
            <h1
              className={cn(
                "min-w-0 font-semibold tracking-tight break-words text-text sm:text-2xl",
                compact ? "text-xl leading-7" : "text-[22px] leading-8",
              )}
            >
              {title}
            </h1>
            {helpText === undefined ? null : (
              <PageHelp title={title} description={helpText} />
            )}
          </div>
          {meta ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {meta}
            </div>
          ) : null}
          {summary ? (
            <p className="mt-1 max-w-prose text-sm leading-5 text-muted">
              {summary}
            </p>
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
  description: string;
}) {
  const t = useTranslations("App");
  return (
    <InfoDialog label={t("aboutPage")} title={title}>
      {description}
    </InfoDialog>
  );
}
