"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { InfoDialog } from "./InfoDialog";

/**
 * The heading row of an ordinary titled task section: an 18/28 semibold
 * heading, optional `helpText` kept behind a compact ⓘ popup (never printed
 * under the heading), optional short inline `meta` (such as a count), and an
 * action slot that wraps below the heading on narrow screens. Outer spacing
 * belongs to the surrounding layout (for example `space-y-section`), so the
 * header adds no margin.
 */
export function SectionHeader({
  title,
  helpText,
  meta,
  actions,
  id,
  level = 2,
  className,
}: {
  readonly title: string;
  /** Reference description kept behind the section's ⓘ popup. */
  readonly helpText?: ReactNode;
  /** Short non-interactive fact or live count beside the heading. */
  readonly meta?: ReactNode;
  readonly actions?: ReactNode;
  /** For `aria-labelledby` on the section this header names. */
  readonly id?: string;
  /** Heading level within the page outline; the visual size stays the same. */
  readonly level?: 2 | 3;
  readonly className?: string;
}) {
  const Heading = level === 3 ? "h3" : "h2";
  const hasHelp =
    helpText !== undefined &&
    helpText !== null &&
    typeof helpText !== "boolean" &&
    helpText !== "";
  const hasMeta =
    meta !== undefined &&
    meta !== null &&
    typeof meta !== "boolean" &&
    meta !== "";
  const hasActions =
    actions !== undefined && actions !== null && typeof actions !== "boolean";
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4",
        hasHelp ? "gap-y-3" : "gap-y-2",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 gap-y-0.5">
        <Heading
          {...(id === undefined ? {} : { id })}
          className="min-w-0 text-lg leading-7 font-semibold tracking-[-0.01em] text-balance break-words text-text"
        >
          {title}
        </Heading>
        {hasHelp ? <SectionHelp title={title} description={helpText} /> : null}
        {hasMeta ? (
          <span className="text-xs font-medium text-muted tabular-nums">
            {meta}
          </span>
        ) : null}
      </div>
      {hasActions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

function SectionHelp({
  title,
  description,
}: {
  readonly title: string;
  readonly description: ReactNode;
}) {
  const t = useTranslations("App");
  return (
    <InfoDialog compact label={t("aboutSection", { title })} title={title}>
      {description}
    </InfoDialog>
  );
}
