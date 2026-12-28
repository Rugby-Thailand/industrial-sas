"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStockCommand } from "@/features/storageKit";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { palletRefs, type StorePage } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import {
  POLE_HEIGHTS,
  poleHeightOf,
  type PoleHeight,
  type PoleLimits,
} from "../../../convex/model/stock/areas";

/** The colours as they are painted, always with the word beside them. */
export const POLE_COLOURS: Record<PoleHeight, string> = {
  low: "bg-sign-5",
  middle: "bg-sign-6",
  high: "bg-sign-3",
};
const TALL: Record<PoleHeight, string> = {
  low: "h-28",
  middle: "h-20",
  high: "h-20",
};

/** The pole as it stands in the hall: tap the colour the pallet reaches. */
export function Pole({
  pole,
  height,
  disabled,
  onChoose,
}: {
  readonly pole: PoleLimits;
  readonly height: PoleHeight | null;
  readonly disabled: boolean;
  readonly onChoose: (height: PoleHeight) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  return (
    <div
      role="group"
      aria-label={t("pole")}
      className="mx-auto w-full max-w-72 rounded-lg border border-border-strong/40"
    >
      {[...POLE_HEIGHTS].reverse().map((one) => (
        <button
          key={one}
          type="button"
          aria-pressed={one === height}
          disabled={disabled}
          onClick={() => onChoose(one)}
          className={cn(
            "group relative flex w-full cursor-pointer items-stretch gap-4 border-b border-border text-left focus-ring first:rounded-t-lg last:rounded-b-lg last:border-b-0 focus-visible:z-10 disabled:cursor-default disabled:opacity-60",
            TALL[one],
            one === height && "bg-selected",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "w-10 shrink-0 group-first:rounded-tl-lg group-last:rounded-bl-lg",
              POLE_COLOURS[one],
            )}
          />
          <span className="self-center">
            <span className="block text-xl font-semibold">
              {t(`poleHeights.${one}`)}
            </span>
            <span className="block text-sm text-muted">
              {t("poleTo", { metres: pole[one] / 1000 })}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The height of a pallet on the storing page: read on the pole before its
 * first spot where that is a must, else a word that can be changed. With
 * another height, another spot may be the best one.
 */
export function usePoleHeight({
  warehouseId,
  page: { pole, pallet, rules, building },
  /** It waits for its spot, and this person may store it. */
  mayStore,
  noSignal,
  onRead,
}: {
  readonly warehouseId: string;
  readonly page: StorePage;
  readonly mayStore: boolean;
  readonly noSignal: boolean;
  /** `changed`: it had a height, and somebody asked to change it. */
  readonly onRead: (changed: boolean) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const read = useStockCommand(palletRefs.setPoleHeight);
  const [open, setOpen] = useState(false);
  const step = useWorkflowStep("pole", "store-pole", open, () =>
    setOpen(false),
  );
  const can = pole !== undefined && pallet !== null && building && mayStore;
  // Its step leaves the address with it, else Back would do nothing once.
  if (open && (!can || noSignal)) setOpen(false);
  if (!can) return { asks: false, busy: false, failure: undefined };
  const { heightMm, needsPole } = pallet;
  const height = heightMm === null ? null : poleHeightOf(heightMm, pole);
  const must = rules.height === "must" && needsPole;
  return {
    /** Nothing else is asked until somebody said it, or went back. */
    asks: must || (!noSignal && (open || heightMm === null)),
    failure: read.failure?.message,
    busy: read.busy,
    pole: (
      <div className="grid gap-3">
        <h2 className="text-center text-lg font-semibold">{t("pole")}</h2>
        <Pole
          pole={pole}
          height={height}
          disabled={read.busy || noSignal}
          onChoose={(next) => {
            if (open && !needsPole && heightMm === pole[next])
              return step.back();
            read.run(
              {
                warehouseId,
                buildingId: building.id,
                palletId: pallet.id,
                height: next,
              },
              () =>
                read.complete(() => {
                  // The question leaves the address before the spot does.
                  if (open) step.complete(() => onRead(true));
                  else onRead(false);
                }),
            );
          }}
        />
      </div>
    ),
    change: noSignal ? null : (
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("poleChange", {
          height: height ? t(`poleHeights.${height}`) : t("poleAbove"),
        })}
        disabled={read.busy}
        onClick={() => {
          setOpen(true);
          step.enter();
        }}
      >
        {height ? (
          <span
            aria-hidden="true"
            className={cn("size-3 rounded-full", POLE_COLOURS[height])}
          />
        ) : null}
        {height ? t(`poleHeights.${height}`) : t("poleAbove")}
        <Pencil aria-hidden="true" />
      </Button>
    ),
  };
}
