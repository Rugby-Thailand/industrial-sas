"use client";

import { MapPin, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { StorePage } from "@/lib/convex/stockApi";
import { Aim } from "./Aim";
import { FloorPicture, type SpotOnFloor } from "./FloorPicture";
import { RowSpots } from "./StoreSpot";
import type { useStoreSpot } from "./useStoreSpot";

/** It would stand in front of pallets that leave sooner. */
export function InFront({ count }: { readonly count: number }) {
  const t = useTranslations("PalletsFloor.store");
  return count ? (
    <p role="alert" className="font-semibold text-danger">
      {t("inFront", { count })}
    </p>
  ) : null;
}

/** The spot a pallet goes to: where it is, its row, and the ways past it. */
export function SpotToGo({
  page,
  pallet,
  place: { plan, stuck, blocks, choose, skipFrom },
  shown,
  floor,
  busy,
  stale,
  noSignal,
  mayCount,
  onCount,
  height,
  sticker,
  onTaken,
  label,
}: {
  readonly page: StorePage;
  readonly pallet: NonNullable<StorePage["pallet"]>;
  readonly place: ReturnType<typeof useStoreSpot>;
  readonly shown: { readonly id: string; readonly code: string };
  readonly floor: SpotOnFloor | null;
  readonly busy: boolean;
  readonly stale: boolean;
  readonly noSignal: boolean;
  readonly mayCount: boolean;
  readonly onCount: () => void;
  /** How high it is on the pole, where that is read. */
  readonly height: ReactNode;
  /** To print it again, after another number was counted. */
  readonly sticker: ReactNode;
  readonly onTaken: () => void;
  /** Where the label of the spot is typed, if it has to be scanned. */
  readonly label: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.store");
  const waits = pallet.state === "waits";
  const kept = pallet.state === "kept";
  const pieces = t("pieces", {
    pieces: pallet.pieces,
    unit: pallet.product.unit,
  });
  return (
    <>
      <div>
        <Aim code={shown.code} />
        {kept ? <p className="text-sm text-muted">{t("kept")}</p> : null}
        <InFront count={blocks} />
      </div>
      {plan && page.row ? (
        <FloorPicture map={plan} row={page.row.name} spot={floor} />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {mayCount && waits && page.rules.count !== "off" && pallet.uncounted ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("change")}
            disabled={busy}
            onClick={onCount}
          >
            {pieces}
            <Pencil aria-hidden="true" />
          </Button>
        ) : (
          <p className="text-sm">{pieces}</p>
        )}
        {height}
        {sticker}
      </div>
      {page.row ? (
        <RowSpots
          row={page.row}
          current={shown.id}
          bad={blocks > 0}
          disabled={busy || kept || noSignal}
          onChoose={choose}
        />
      ) : null}
      {waits && !stuck ? (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || stale || noSignal}
            onClick={() => skipFrom(shown.id)}
          >
            <MapPin aria-hidden="true" />
            {t("another")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || stale || noSignal}
            onClick={onTaken}
          >
            {t("taken")}
          </Button>
        </div>
      ) : null}
      {label}
    </>
  );
}
