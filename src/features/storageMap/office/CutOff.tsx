"use client";

import { useTranslations } from "next-intl";
import { Notice } from "@/components/ui/Notice";

/** The building has more than one read takes, so the figures are too low. */
export function CutOff() {
  const t = useTranslations("StockOffice");
  return <Notice tone="warning" title={t("cutOff")} />;
}
