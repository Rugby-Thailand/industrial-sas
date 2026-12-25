"use client";

import { PackageOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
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
    <div className="space-y-1">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3">
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <PackageOpen aria-hidden="true" className="size-4 text-muted" />
          {t("title")}
          <span aria-hidden="true" className="text-muted tabular-nums">
            {words.line(
              `${there}/${pallets.length}`,
              coming > 0 && t("coming", { count: coming }),
            )}
          </span>
          <span className="sr-only">
            {t("thereSaid", { count: there, total: pallets.length })}
          </span>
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
    </div>
  );
}
