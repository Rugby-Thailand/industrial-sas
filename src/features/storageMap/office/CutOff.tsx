"use client";

import { useTranslations } from "next-intl";
import { Notice } from "@/components/ui/Notice";

/**
 * The building has more than one read takes, so the figures are too low: pallets
 * are not counted, or in a report about days (`of`) the oldest changes.
 */
export function CutOff({ of = "stock" }: { readonly of?: "stock" | "days" }) {
  const t = useTranslations("StockOffice");
  return (
    <Notice tone="warning" title={t(of === "days" ? "cutOffDays" : "cutOff")} />
  );
}
