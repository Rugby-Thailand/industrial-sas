"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, OfficePage } from "../desk/pages";

export function OfficePages({
  page,
}: {
  readonly page: DeskPage & { readonly at: OfficePage };
}) {
  const t = useTranslations("StockOffice");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
