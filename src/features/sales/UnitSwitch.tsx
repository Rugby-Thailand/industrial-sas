"use client";

import { ArrowLeftRight } from "lucide-react";
import { useTranslations } from "next-intl";

/** % or baht. The amount stays the same. */
export function UnitSwitch({
  unit,
  onSwap,
}: {
  readonly unit: "PERCENT" | "AMOUNT";
  readonly onSwap: () => void;
}) {
  const t = useTranslations("Sales.price");
  return (
    <button
      type="button"
      aria-label={t(unit === "PERCENT" ? "toBaht" : "toPercent")}
      className="relative inline-flex min-h-7 shrink-0 items-center gap-0.5 rounded-sm bg-accent-surface px-1 text-xs font-semibold text-link focus-ring after:absolute after:-inset-2 dense:min-h-6"
      onClick={onSwap}
    >
      {unit === "PERCENT" ? "%" : "฿"}
      <ArrowLeftRight aria-hidden="true" className="size-3" />
    </button>
  );
}
