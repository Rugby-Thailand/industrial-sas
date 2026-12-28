"use client";

import { useTranslations } from "next-intl";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand } from "@/features/storageKit";
import { packingRefs, type StorePallet } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { SharedCount } from "./SharedPallet";
import { CountedElsewhere, useRecount } from "./useRecount";

/**
 * "How many are on it?" A different number changes the pallet, with the same
 * rule as at the bay; the same number writes nothing.
 */
export function StoreCount({
  warehouseId,
  pallet,
  outdated,
  onCounted,
}: {
  readonly warehouseId: string;
  readonly pallet: StorePallet;
  /** A number confirmed before is no longer what the pallet has. */
  readonly outdated: boolean;
  readonly onCounted: (pieces: number, changed: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const change = useStockCommand(packingRefs.change);
  // Another phone can change the pallet while somebody counts it here. Of a
  // pallet that jobs share, how many of each is asked.
  const count = useRecount(pallet, {
    hold: change.busy,
    onRestart: change.clear,
  });
  const { pieces, changed } = count;
  const draft = useNavigationDraft({
    dirty: changed,
    pending: false,
    discard: count.reset,
  });
  const { unit } = pallet.product;
  const whole = countsWhole(unit);
  const more =
    change.failure?.code === "MORE_THAN_ORDERED"
      ? Number(change.failure.values?.more)
      : undefined;
  const save = () => {
    if (!pieces || !count.fits) return;
    if (!changed) return onCounted(count.was, false);
    change.run(
      {
        warehouseId,
        palletId: pallet.id,
        rev: count.rev,
        pieces,
        ...count.args,
        ...(more === undefined ? {} : { over: more }),
      },
      () => {
        draft.settle();
        count.settle();
        change.complete(() => onCounted(pieces, true));
      },
    );
  };
  return (
    <div className="grid justify-items-center gap-3">
      <p className="text-center text-2xl font-semibold">
        {t("howMany", { pallet: pallet.code })}
      </p>
      <p className="text-sm text-muted">{t("bay", { pieces: count.was })}</p>
      <CountedElsewhere pieces={count.news ?? (outdated ? count.was : null)} />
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
          value={count.all}
          disabled={change.busy}
          onChange={(next) => {
            change.clear();
            count.setAll(next);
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
