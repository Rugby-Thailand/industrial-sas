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
import { WhoseJob } from "./SharedPallet";

/** Only so many pieces of a pallet go. The rest stays under its number. */
export function TakePart({
  pallet: { pieces: now, onPallet, product, shares, jobId },
  ready,
  onLoad,
}: {
  readonly pallet: LoadPallet;
  readonly ready: boolean;
  /** With the job they are of, when several share the pallet. */
  readonly onLoad: (pieces: number, jobId?: string) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const format = useFormatter();
  const [pieces, setPieces] = useState<number | null>(now);
  const [of, setOf] = useState<string | null>(jobId);
  const index = shares.findIndex(({ id }) => id === of);
  const share = shares[index];
  const asks = shares.length > 0 && !share;
  const whole = countsWhole(product.unit);
  const amount = (value: number) => `${format.number(value)} ${product.unit}`;
  const most = share?.pieces ?? onPallet;
  const stays = roundPieces(onPallet - (pieces ?? 0));
  const fits = !asks && pieces !== null && pieces > 0 && pieces <= most;
  return (
    <>
      <div className="grid justify-items-center gap-3">
        <PalletPicture
          full={asks ? 1 : (pieces ?? 0) / onPallet}
          job={Math.max(0, index)}
          others={
            asks ? shares.slice(1).map((one) => one.pieces / onPallet) : []
          }
        />
        {shares.length ? (
          <WhoseJob
            shares={shares}
            value={of}
            unit={product.unit}
            // Mostly all of one job goes, as it leaves on another day.
            onChoose={(next) => {
              setOf(next.id);
              setPieces(next.pieces);
            }}
          />
        ) : null}
        {asks ? null : (
          <NumberBox
            big
            steps
            className="w-full max-w-72"
            label={t("partPieces")}
            unit={product.unit}
            whole={whole}
            min={whole ? 1 : 0.001}
            max={most}
            value={pieces}
            onChange={setPieces}
          />
        )}
        <p role="status" className="min-h-5 text-center text-sm text-muted">
          {fits && stays > 0 ? t("partStays", { pieces: amount(stays) }) : null}
        </p>
      </div>
      <StickyActionBar placement="responsive">
        <Button
          className="h-14 w-full text-lg"
          disabled={!fits || !ready}
          onClick={() => {
            if (pieces) onLoad(pieces, share?.id);
          }}
        >
          {asks ? t("part") : t("partLoad", { pieces: amount(pieces ?? 0) })}
        </Button>
      </StickyActionBar>
    </>
  );
}
