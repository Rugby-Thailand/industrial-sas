"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { PageBackButton } from "./PageBackButton";
import { PageBreadcrumbs, type Crumb } from "./PageBreadcrumbs";
import { IconButton } from "./IconButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

export function PageHeader({
  title,
  helpText,
  description,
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
  /** @deprecated Use helpText for dialog help or summary for visible copy. */
  readonly description?: string;
  /** Concise supporting text for the current task. */
  readonly summary?: string;
  /** Short identifying facts under the title, such as a record code and status. */
  readonly meta?: ReactNode;
  readonly children?: ReactNode;
  /** Keep brief context beside a short page title on narrow screens. */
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
  const resolvedHelpText = helpText ?? description;
  return (
    <header className={cn("space-y-2", compact ? "mb-3" : "mb-4")}>
      {breadcrumbs?.length ? (
        <PageBreadcrumbs trail={breadcrumbs} current={title} />
      ) : null}
      <div
        className={cn(
          "flex flex-wrap justify-between gap-x-4 gap-y-2",
          compact ? "items-center" : "items-start",
        )}
      >
        <div
          className={cn("min-w-0 flex-1", compact ? "basis-24" : "basis-64")}
        >
          <div className="flex min-h-touch items-center gap-1">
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
            <h1 className="min-w-0 text-[22px] leading-8 font-semibold tracking-tight break-words text-text sm:text-2xl">
              {title}
            </h1>
            {resolvedHelpText === undefined ? null : (
              <PageHelp title={title} description={resolvedHelpText} />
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
    <Dialog>
      <DialogTrigger asChild>
        <IconButton
          variant="ghost"
          label={t("aboutPage")}
          className="text-muted"
        >
          <Info aria-hidden="true" className="size-4" />
        </IconButton>
      </DialogTrigger>
      <DialogContent className="max-w-lg" closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="mt-3 leading-relaxed">
            {description}
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
