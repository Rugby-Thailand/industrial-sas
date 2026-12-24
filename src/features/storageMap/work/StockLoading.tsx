"use client";

import { useTranslations } from "next-intl";

/** In place of figures and lists that would say "empty" too early. */
export function StockLoading() {
  const t = useTranslations("StockWork.stock");
  return (
    <p role="status" className="text-sm text-muted">
      {t("loading")}
    </p>
  );
}
