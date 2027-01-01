"use client";

import { QrCode as LabelIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { QrCode } from "@/components/ui/QrCode";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useWords } from "../parts/useWords";
import { useGo } from "../parts/useGo";

/** The label as it is printed, so it can be scanned from the screen too. */
export function PalletLabel({
  pallet,
  product,
}: {
  readonly pallet: BoardPallet;
  readonly product: string;
}) {
  const t = useTranslations("StockWork.pallet");
  const words = useWords();
  const go = useGo();
  return (
    <Disclosure level={3} icon={LabelIcon} label={t("label")}>
      <div className="flex items-center gap-3">
        <QrCode
          value={`ISAS:PALLET:1:${pallet.id}`}
          label={t("labelOf", { pallet: pallet.code })}
          size={96}
          padding={8}
        />
        <div className="min-w-0 text-sm">
          <p className="font-semibold">{pallet.code}</p>
          <p className="wrap-anywhere text-muted">{product}</p>
          <p className="text-muted">
            {words.pieces(pallet.pieces, pallet.productId)}
          </p>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="px-0 dense:px-0"
            onClick={() =>
              go.withPallets({ at: "labels", tab: "pallets" }, [pallet.id])
            }
          >
            {t("printLabel")}
          </Button>
        </div>
      </div>
    </Disclosure>
  );
}
