"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

export function TableScroller({
  label,
  testId,
  children,
  focusable = true,
}: {
  readonly label: string;
  readonly focusable?: boolean;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  const t = useTranslations("Table");

  return (
    <div
      className="@container/table min-w-0 overflow-hidden rounded-lg border border-border bg-surface"
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <div
        role="region"
        aria-label={label}
        tabIndex={focusable ? 0 : -1}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {children}
      </div>
      <p className="border-t border-border px-4 py-2 text-xs text-muted @2xl/table:hidden">
        {t("scrollHint")}
      </p>
    </div>
  );
}
