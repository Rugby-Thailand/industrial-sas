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
import { SharedCount, useSharedCount } from "./SharedPallet";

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
  const [all, setAll] = useState<number | null>(was);
  // Of a pallet that jobs share, how many of each is asked.
  const count = useSharedCount(pallet.shares);
  const pieces = count.shared ? count.total : all;
  const changed = count.shared ? count.changed : all !== was;
  const draft = useNavigationDraft({
    dirty: changed,
    pending: false,
    discard: () => {
      setAll(was);
      count.reset();
    },
  });
  const { unit } = pallet.product;
  const whole = countsWhole(unit);
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  const save = () => {
    if (!pieces || !count.fits) return;
    if (!changed) return onCounted(was, false);
    change.run(
      {
        warehouseId,
        palletId: pallet.id,
        rev,
        pieces,
        ...count.args,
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
      {count.shared ? (
        <SharedCount
          count={count}
          label={t("count")}
          unit={unit}
          disabled={change.busy}
          onChange={change.clear}
        />
      ) : (
        <NumberBox
          big
          steps
          className="w-full max-w-72 text-center"
          label={t("count")}
          unit={unit}
          whole={whole}
          min={whole ? 1 : 0.001}
          value={all}
          disabled={change.busy}
          onChange={(next) => {
            change.clear();
            setAll(next);
          }}
        />
      )}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={change.failure?.message ?? null} />
        <Button
          className="h-14 w-full text-lg"
          pending={change.busy}
          disabled={!pieces || !count.fits}
          onClick={save}
        >
          {t(more === undefined ? "save" : "sendAll", { pieces: pieces ?? 0 })}
        </Button>
      </StickyActionBar>
    </div>
  );
}
