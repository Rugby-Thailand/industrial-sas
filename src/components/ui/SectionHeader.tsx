"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { hasHeaderContent } from "./hasHeaderContent";
import { InfoDialog } from "./InfoDialog";

/**
 * An action without a box lines its words up with the card's edge, so each
 * margin undoes the button's own padding for its size. An icon-only button has
 * no padding to undo.
 */
const FLUSH_ACTIONS = [
  "[&>:is([data-variant=ghost],[data-variant=link]):not([data-size=icon]):first-child]:-ml-3 [&>:is([data-variant=ghost],[data-variant=link]):not([data-size=icon]):last-child]:-mr-3",
  "dense:[&>:is([data-variant=ghost],[data-variant=link])[data-size=touch]:first-child]:-ml-2.5 dense:[&>:is([data-variant=ghost],[data-variant=link])[data-size=touch]:last-child]:-mr-2.5",
  "dense:[&>:is([data-variant=ghost],[data-variant=link])[data-size=sm]:first-child]:-ml-2 dense:[&>:is([data-variant=ghost],[data-variant=link])[data-size=sm]:last-child]:-mr-2",
];

/**
 * The heading row of an ordinary titled task section: a 16/24 semibold
 * heading (14/20 at level 3), optional `helpText` kept behind a compact ⓘ popup (never printed
 * under the heading), optional short inline `meta` (such as a count), and an
 * action slot that wraps below the heading on narrow screens. Outer spacing
 * belongs to the surrounding layout (for example `space-y-section`), so the
 * header adds no margin.
 */
export function SectionHeader({
  title,
  icon: Icon,
  helpText,
  meta,
  actions,
  id,
  level = 2,
  className,
}: {
  readonly title: string;
  readonly icon?: LucideIcon;
  /** Reference description kept behind the section's ⓘ popup. */
  readonly helpText?: ReactNode;
  /** Short non-interactive fact or live count beside the heading. */
  readonly meta?: ReactNode;
  readonly actions?: ReactNode;
  /** For `aria-labelledby` on the section this header names. */
  readonly id?: string;
  /** Heading level within the page outline; level 3 is one size smaller. */
  readonly level?: 2 | 3;
  readonly className?: string;
}) {
  const Heading = level === 3 ? "h3" : "h2";
  const hasHelp = hasHeaderContent(helpText);
  const hasMeta = hasHeaderContent(meta);
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4",
        hasHelp ? "gap-y-4" : "gap-y-2",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 gap-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          {Icon === undefined ? null : (
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
          )}
          <Heading
            {...(id === undefined ? {} : { id })}
            className={cn(
              "min-w-0 font-semibold text-balance break-words text-text",
              level === 3 ? "text-sm leading-5" : "text-base leading-6",
            )}
          >
            {title}
          </Heading>
          {hasHelp ? (
            <SectionHelp title={title} description={helpText} />
          ) : null}
        </div>
        {hasMeta ? (
          <span className="text-xs font-medium text-muted tabular-nums">
            {meta}
          </span>
        ) : null}
      </div>
      {hasHeaderContent(actions) ? (
        <div className={cn("flex flex-wrap items-center gap-2", FLUSH_ACTIONS)}>
          {actions}
        </div>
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
