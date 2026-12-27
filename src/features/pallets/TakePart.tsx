"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox } from "@/features/storageKit";
import type { LoadPallet } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { PalletPicture } from "./PalletPicture";

/** Only so many pieces of a pallet go. The rest stays under its number. */
export function TakePart({
  pallet: { pieces: now, onPallet, product },
  ready,
  onLoad,
}: {
  readonly pallet: LoadPallet;
  readonly ready: boolean;
  readonly onLoad: (pieces: number) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const format = useFormatter();
  const [pieces, setPieces] = useState<number | null>(now);
  const whole = countsWhole(product.unit);
  const amount = (value: number) => `${format.number(value)} ${product.unit}`;
  const stays = roundPieces(onPallet - (pieces ?? 0));
  const fits = pieces !== null && pieces > 0 && stays >= 0;
  return (
    <>
      <div className="grid justify-items-center gap-3">
        <PalletPicture full={(pieces ?? 0) / onPallet} />
        <NumberBox
          big
          steps
          className="w-full max-w-72"
          label={t("partPieces")}
          unit={product.unit}
          whole={whole}
          min={whole ? 1 : 0.001}
          max={onPallet}
          value={pieces}
          onChange={setPieces}
        />
        <p role="status" className="min-h-5 text-center text-sm text-muted">
          {fits && stays > 0 ? t("partStays", { pieces: amount(stays) }) : null}
        </p>
      </div>
      <StickyActionBar placement="responsive">
        <Button
          className="h-14 w-full text-lg"
          disabled={!fits || !ready}
          onClick={() => {
            if (pieces) onLoad(pieces);
          }}
        >
          {t("partLoad", { pieces: amount(pieces ?? 0) })}
        </Button>
      </StickyActionBar>
    </>
  );
}
