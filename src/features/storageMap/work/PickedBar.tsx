"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { isExpired } from "../../../../convex/model/stock/leave";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk } from "../desk/DeskContext";
import { useGo } from "../parts/useGo";
import type { Rights } from "../parts/useRights";
import type { Steps } from "./useSteps";

/** What can be done with the ticked pallets, above their list. */
export function PickedBar({
  picked,
  rights,
  steps,
}: {
  readonly picked: readonly PlacedPallet[];
  readonly rights: Rights;
  readonly steps: Steps;
}) {
  const t = useTranslations("StockWork.picked");
  const { setPicked } = useDesk();
  const go = useGo();
  if (picked.length === 0) return null;
  const idsOf = (some: readonly PlacedPallet[]) =>
    some.map(({ pallet }) => pallet.id);
  const free = picked.filter(({ pallet }) => pallet.hold === undefined);
  return (
    <section
      aria-label={t("title")}
      className="flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg border border-border bg-selected p-1"
    >
      <IconButton
        label={t("clear")}
        variant="ghost"
        onClick={() => setPicked(new Set())}
      >
        <X aria-hidden="true" />
      </IconButton>
      <p role="status" className="mr-auto text-sm font-semibold">
        {t("count", { count: picked.length })}
      </p>
      {rights.approve ? (
        free.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => go.withPallets({ at: "hold" }, idsOf(free))}
          >
            {t("hold")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={steps.busy}
            onClick={() => steps.endHold(steps.of(idsOf(picked)))}
          >
            {t("endHold")}
          </Button>
        )
      ) : null}
      {rights.approve && sameProduct(picked) ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => go.withPallets({ at: "setLot" }, idsOf(picked))}
        >
          {t("lot")}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() =>
          go.withPallets({ at: "labels", tab: "pallets" }, idsOf(picked))
        }
      >
        {t("labels")}
      </Button>
    </section>
  );
}

/** A lot belongs to one product. */
const sameProduct = ([first, ...others]: readonly PlacedPallet[]) =>
  others.every(({ pallet }) => pallet.productId === first?.pallet.productId);

/** Ship or move the ticked pallets, and why one of the two is off. */
export function PickedFoot({
  picked,
  rights,
  today,
}: {
  readonly picked: readonly PlacedPallet[];
  readonly rights: Rights;
  readonly today: string;
}) {
  const t = useTranslations("StockWork.picked");
  const go = useGo();
  const ids = picked.map(({ pallet }) => pallet.id);
  const count = ids.length;
  const stays = staysWhy(picked, today);
  return (
    <>
      {rights.plan && stays ? (
        <p className="min-w-full text-xs text-muted">{t(`stays.${stays}`)}</p>
      ) : null}
      {rights.plan ? (
        <Button
          type="button"
          variant="outline"
          disabled={stays !== null}
          onClick={() => go.withPallets({ at: "ship" }, ids)}
        >
          {t("ship", { count })}
        </Button>
      ) : null}
      {rights.move ? (
        <Button
          type="button"
          onClick={() => go.withPallets({ at: "move" }, ids)}
        >
          {t("move", { count })}
        </Button>
      ) : null}
    </>
  );
}

/** Why these pallets cannot be shipped together. */
function staysWhy(picked: readonly PlacedPallet[], today: string) {
  if (picked.some(({ pallet }) => pallet.hold !== undefined)) return "hold";
  if (picked.some(({ pallet }) => pallet.shipmentId)) return "booked";
  return picked.some(({ pallet }) => isExpired(pallet, today))
    ? "expired"
    : null;
}
