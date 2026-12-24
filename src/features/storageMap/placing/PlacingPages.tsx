"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, PlacingPage } from "../desk/pages";

export function PlacingPages({
  page,
}: {
  readonly page: DeskPage & { readonly at: PlacingPage };
}) {
  const t = useTranslations("StockPlacing");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
