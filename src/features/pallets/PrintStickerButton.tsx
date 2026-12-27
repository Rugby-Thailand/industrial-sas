"use client";

import { Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { StickerSaid, useStickerPrint } from "./useStickerPrint";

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
      <StickerSaid asked={asked?.palletId === palletId ? asked : null} />
      {sheet}
    </div>
  );
}
