"use client";

import { Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useStickerPrint } from "./useStickerPrint";

/** For a pallet's own page: its sticker was torn off. */
export function PrintStickerButton({
  warehouseId,
  palletId,
}: {
  readonly warehouseId: string;
  readonly palletId: string;
}) {
  const t = useTranslations("PalletsFloor.sticker");
  const { asked, sheet, print } = useStickerPrint(warehouseId);
  const mine = asked?.palletId === palletId ? asked.state : null;
  return (
    <div className="grid justify-items-start">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => print(palletId)}
      >
        <Tag aria-hidden="true" />
        {t("print")}
      </Button>
      <p role="status" className="text-xs text-muted empty:hidden">
        {mine === "sent" ? t("sent") : mine === "failed" ? t("gone") : null}
      </p>
      {sheet}
    </div>
  );
}
