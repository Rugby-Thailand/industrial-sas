"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { NUMBER_LOST } from "./memory";
import { useKeptTexts } from "./useKeptTexts";
import type { KeptStoring } from "./useKeptStoring";

/**
 * Above the main button of the storing page: a pallet that went out later and
 * was not stored. Its own page has the questions for it.
 */
export function KeptAsk({
  storing,
  onLook,
}: {
  readonly storing: KeptStoring;
  /** Opens the pallet, with the spot that was not possible. */
  readonly onLook: (palletId: string, spot: string | null) => void;
}) {
  const t = useTranslations("PalletsFloor.kept");
  const { palletOf, spotOf, whyNot } = useKeptTexts();
  const { asks, outbox } = storing;
  const why = asks && whyNot(asks);
  if (!asks || !why) return null;
  const [palletId] = asks.content.palletIds ?? [];
  return (
    <section role="alert" className="mb-2 grid gap-2">
      <p className="font-semibold text-warning">
        {t("notStored", { pallet: palletOf(asks), spot: spotOf(asks) })}
      </p>
      <p className="text-sm">{why}</p>
      <div className="flex flex-wrap gap-2">
        {palletId ? (
          <Button
            variant="outline"
            onClick={() => onLook(palletId, asks.content.locationId ?? null)}
          >
            {t("lookAgain")}
          </Button>
        ) : asks.stopped === NUMBER_LOST ? null : (
          <Button variant="outline" onClick={() => outbox.again(asks)}>
            {t("again")}
          </Button>
        )}
        <Button variant="ghost" onClick={() => outbox.drop(asks)}>
          {t("throwAway")}
        </Button>
      </div>
    </section>
  );
}
