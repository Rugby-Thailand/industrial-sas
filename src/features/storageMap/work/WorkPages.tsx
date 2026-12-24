"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, WorkPage } from "../desk/pages";

export function WorkPages({
  page,
}: {
  readonly page: DeskPage & { readonly at: WorkPage };
}) {
  const t = useTranslations("StockWork");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
