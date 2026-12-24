"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { totalsOf } from "./stockRows";

/** Spots, pallets and room on one line. */
export function SpaceLine({
  totals,
  side,
}: {
  readonly totals: ReturnType<typeof totalsOf>;
  readonly side?: ReactNode;
}) {
  const t = useTranslations("StockWork.sum");
  const b = (chunks: ReactNode) => (
    <strong className="font-semibold text-text">{chunks}</strong>
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <p className="flex flex-wrap gap-x-3 text-sm text-muted tabular-nums">
        <span>{t.rich("spots", { count: totals.spots, b })}</span>
        <span>{t.rich("pallets", { count: totals.pallets, b })}</span>
        <span>{t.rich("free", { count: totals.free, b })}</span>
        <span>{t.rich("full", { percent: totals.percent, b })}</span>
      </p>
      {side}
    </div>
  );
}
