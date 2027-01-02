"use client";

import { useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";

/** A part of the settings that did not load; the others go on. */
export function Failed() {
  const t = useTranslations("CustomerLine");
  return <Notice tone="danger" title={t("failed")} body={t("failedHint")} />;
}
