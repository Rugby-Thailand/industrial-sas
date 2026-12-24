"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, CountingPage } from "../desk/pages";

export function CountingPages({
  page,
}: {
  readonly page: DeskPage & { readonly at: CountingPage };
}) {
  const t = useTranslations("StockCounting");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
