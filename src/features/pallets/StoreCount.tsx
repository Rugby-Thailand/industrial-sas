"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand } from "@/features/storageKit";
import { packingRefs, type StorePallet } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../convex/model/stock/amounts";

/**
 * "How many are on it?" A different number changes the pallet, with the same
 * rule as at the bay; the same number writes nothing.
 */
export function StoreCount({
  warehouseId,
  pallet,
  onCounted,
}: {
  readonly warehouseId: string;
  readonly pallet: StorePallet;
  readonly onCounted: (pieces: number, changed: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const change = useStockCommand(packingRefs.change);
  // As they were when the question came up.
  const [{ rev, pieces: was }] = useState(pallet);
  const [pieces, setPieces] = useState<number | null>(was);
  const draft = useNavigationDraft({
    dirty: pieces !== was,
    pending: false,
    discard: () => setPieces(was),
  });
  const { unit } = pallet.product;
  const whole = countsWhole(unit);
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  const save = () => {
    if (!pieces) return;
    if (pieces === was) return onCounted(was, false);
    change.run(
      {
        warehouseId,
        palletId: pallet.id,
        rev,
        pieces,
        ...(more === undefined ? {} : { over: more }),
      },
      () => {
        draft.settle();
        change.complete(() => onCounted(pieces, true));
      },
    );
  };
  return (
    <div className="grid justify-items-center gap-3">
      <p className="text-center text-2xl font-semibold">
        {t("howMany", { pallet: pallet.code })}
      </p>
      <p className="text-sm text-muted">{t("bay", { pieces: was })}</p>
      <NumberBox
        big
        steps
        className="w-full max-w-72 text-center"
        label={t("count")}
        unit={unit}
        whole={whole}
        min={whole ? 1 : 0.001}
        value={pieces}
        disabled={change.busy}
        onChange={(next) => {
          change.clear();
          setPieces(next);
        }}
      />
      <StickyActionBar placement="responsive">
        <ErrorNotice message={change.failure?.message ?? null} />
        <Button
          className="h-14 w-full text-lg"
          pending={change.busy}
          disabled={!pieces}
          onClick={save}
        >
          {t(more === undefined ? "save" : "sendAll", { pieces: pieces ?? 0 })}
        </Button>
      </StickyActionBar>
    </div>
  );
}
