"use client";

import { useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useCan } from "@/hooks/useCan";
import { shipmentRefs, type ShipmentPage } from "@/lib/convex/stockApi";
import { isStaging } from "../../../../convex/model/stock/fit";
import { useDesk } from "../desk/DeskContext";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";

/**
 * How many pallets stand where the truck is loaded, with one press to plan
 * the moves for the others. A building without such a place has none of this.
 */
export function WaitingArea({ shipment }: { readonly shipment: ShipmentPage }) {
  const t = useTranslations("StockTrade.waitingArea");
  const words = useWords();
  const id = useId();
  const { warehouseId, board } = useDesk();
  const mayMove = useCan("stock", "movePallets");
  const task = useStockTask(shipmentRefs.bringOut);
  const { places, pallets: placed, loading } = board.stock;
  const exists = useMemo(
    () => places.some(({ place }) => isStaging(place)),
    [places],
  );
  const { pallets } = shipment;
  if (!exists || !pallets.length) return null;
  const there = pallets.filter((pallet) => pallet.inWaitingArea).length;
  const coming = pallets.filter((pallet) => {
    const target = placed.get(pallet.id)?.target;
    return !pallet.inWaitingArea && target && isStaging(target.place);
  }).length;
  const rest = pallets.length - there - coming;
  // One that is not here yet may be on its way already.
  const unknown =
    loading &&
    pallets.some(({ id, inWaitingArea }) => !inWaitingArea && !placed.has(id));
  return (
    <section aria-labelledby={id} className="space-y-1">
      <SectionHeader id={id} level={3} title={t("title")} />
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <p className="min-w-0 text-sm">
          {words.line(
            t("there", { count: there, total: pallets.length }),
            coming > 0 && t("coming", { count: coming }),
          )}
        </p>
        {mayMove && rest > 0 && !unknown ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            pending={task.busy}
            onClick={() =>
              task.act({ warehouseId, shipmentId: shipment.id }, t("planned"))
            }
          >
            {t(there + coming > 0 ? "bringRest" : "bring")}
          </Button>
        ) : null}
      </div>
      <ErrorNotice message={task.failure?.message ?? null} />
    </section>
  );
}
