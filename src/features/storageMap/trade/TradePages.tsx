"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, TradePage } from "../desk/pages";

export function TradePages({
  page,
}: {
  readonly page: DeskPage & { readonly at: TradePage };
}) {
  const t = useTranslations("StockTrade");
  return <PanelPage title={t("title")}>{page.at}</PanelPage>;
}
