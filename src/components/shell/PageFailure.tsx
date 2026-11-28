"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import type { Crumb } from "@/components/ui/PageBreadcrumbs";
import { Spinner } from "@/components/ui/spinner";
import { Link } from "@/i18n/navigation";

/**
 * Long enough to see that a retry ran, so one that fails again does not look
 * like a dead button; short enough not to slow the next attempt.
 */
const RETRY_FEEDBACK_MS = 800;

/**
 * A page that could not render: its place (the module page above it, when
 * known), an h1 naming what failed, the likely cause and what else to do,
 * then a retry (primary) and, when there is one, a safe destination
 * (secondary), and what to quote if it keeps failing. Back keeps the real
 * origin; a directly opened failure invents no parent.
 */
export function PageFailure({
  title,
  cause,
  hint,
  breadcrumbs,
  recovery,
  retryLabel,
  onRetry,
  reference,
}: {
  readonly title: string;
  readonly cause: string;
  readonly hint: string;
  readonly breadcrumbs?: readonly Crumb[];
  readonly recovery?: { readonly href: string; readonly label: string };
  readonly retryLabel: string;
  readonly onRetry: () => void;
  /** What a member quotes to their administrator, under the actions. */
  readonly reference?: ReactNode;
}) {
  // Presentation only: the same mounted button/status nodes change copy,
  // styling and busy attributes; no foreground or history entry is created.
  const [retrying, setRetrying] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const t = useTranslations("Error");
  useEffect(() => {
    // Next replaces the failed boundary after a retry. Restore its action
    // when that replacement left focus on the document.
    if (document.activeElement === document.body) retryButton.current?.focus();
  }, []);
  useEffect(() => {
    if (!retrying) return;
    const timer = window.setTimeout(
      () => setRetrying(false),
      RETRY_FEEDBACK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [retrying]);

  return (
    <div data-testid="route-error" className="w-full max-w-2xl">
      <PageHeader
        title={title}
        backFallbackHref={null}
        {...(breadcrumbs === undefined ? {} : { breadcrumbs })}
      />
      <Notice tone="danger" role="alert" title={cause} body={hint} />
      <div className="mt-4 flex flex-wrap gap-2">
        {/*
         * Busy rather than natively disabled while it runs, so keyboard focus
         * stays on it for the next attempt.
         */}
        <Button
          ref={retryButton}
          type="button"
          aria-disabled={retrying || undefined}
          aria-busy={retrying || undefined}
          onClick={() => {
            if (retrying) return;
            setRetrying(true);
            onRetry();
          }}
          data-testid="route-error-retry"
        >
          <Spinner
            aria-hidden="true"
            className={cn(!retrying && "invisible")}
          />
          <span className="inline-grid">
            <span aria-hidden="true" className="invisible [grid-area:1/1]">
              {retryLabel}
            </span>
            <span aria-hidden="true" className="invisible [grid-area:1/1]">
              {t("retrying")}
            </span>
            <span className="[grid-area:1/1]">
              {retrying ? t("retrying") : retryLabel}
            </span>
          </span>
        </Button>
        {recovery === undefined ? null : (
          <Button asChild variant="outline">
            <Link href={recovery.href} data-testid="route-error-recovery">
              {recovery.label}
            </Link>
          </Button>
        )}
      </div>
      <span role="status" className="sr-only">
        {retrying ? t("retrying") : ""}
      </span>
      {reference}
    </div>
  );
}
