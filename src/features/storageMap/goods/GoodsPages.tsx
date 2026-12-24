"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, GoodsPage } from "../desk/pages";

export function GoodsPages({
  page,
}: {
  readonly page: DeskPage & { readonly at: GoodsPage };
}) {
  const t = useTranslations("StockGoods");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
