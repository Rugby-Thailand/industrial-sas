"use client";

import { useTranslations } from "next-intl";
import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useWords } from "../parts/useWords";
import { useGo } from "./useGo";

const SIZE = 96;
// The encoder loads with the first pallet somebody opens.
const QRCodeSVG = lazy(() =>
  import("qrcode.react").then((module) => ({ default: module.QRCodeSVG })),
);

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
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{t("label")}</h3>
      <div className="flex items-center gap-3">
        <div className="shrink-0 rounded-lg bg-white p-2">
          <Suspense fallback={<div style={{ width: SIZE, height: SIZE }} />}>
            <QRCodeSVG
              value={`ISAS:PALLET:1:${pallet.id}`}
              size={SIZE}
              title={t("labelOf", { pallet: pallet.code })}
              role="img"
              className="block"
            />
          </Suspense>
        </div>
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
    </section>
  );
}
