"use client";

import { useTranslations } from "next-intl";
import { PanelPage } from "../desk/PanelPage";
import { NothingHere } from "./NothingHere";

/** A link to a pallet that left the building, or never was in it. */
export function GonePallet() {
  const t = useTranslations("StockPlacing.gone");
  return (
    <PanelPage title={t("title")} parent={{ at: "stock" }}>
      <NothingHere title={t("notHere")} body={t("hint")} way="toStock" />
    </PanelPage>
  );
}
