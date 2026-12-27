"use client";

import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { shipmentRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { canFill } from "./canLeave";
import { DueDay } from "./Late";
import { Ring } from "./Ring";
import { useRights } from "./useRights";
import { useStockTask } from "./useStockTask";
import { useTradeWords } from "./useTradeWords";
import { useWords } from "./useWords";

type Planned = NonNullable<RefValue<typeof shipmentRefs.list>>["items"][number];

/** A planned shipment: how far loading is, and what it still misses. */
export function ShipmentRow({ shipment }: { readonly shipment: Planned }) {
  const t = useTranslations("StockMap.shipment");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, open, board, today } = useDesk();
  const rights = useRights();
  const task = useStockTask(shipmentRefs.fill);
  const { id, short, loaded, waiting, pallets } = shipment;
  const name = trade.nameOf(shipment);
  const fills =
    rights.plan &&
    canFill(
      board.stock,
      shipment,
      today,
      shipment.to?.kind === "BUILDING" ? [] : board.rules.nextSigns,
    );
  return (
    <ListRow
      arrow={false}
      leading={
        <Ring share={pallets ? loaded / pallets : 0}>
          {loaded ? `${loaded}/${pallets}` : <Truck />}
        </Ring>
      }
      title={name}
      facts={
        <>
          <DueDay day={shipment.leavesOn} late={shipment.late} />
          {` · ${words.line(
            words.pallets(pallets),
            waiting > 0 && t("waiting", { count: waiting }),
            shipment.reference ?? shipment.number,
          )}`}
          {loaded ? (
            <span className="sr-only">{t("loaded", { count: loaded })}</span>
          ) : null}
        </>
      }
      onOpen={() => open({ at: "shipment", id })}
      actions={
        rights.goods && pallets > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={t(loaded ? "goOnWith" : "loadOf", { name })}
            onClick={() => open({ at: "load", id })}
          >
            {t(loaded ? "goOn" : "load")}
          </Button>
        ) : null
      }
      footer={
        short.length || fills ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-xs leading-4 text-warning">
                {short.length ? t("short", { what: trade.lines(short) }) : null}
              </p>
              {fills ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  pending={task.busy}
                  aria-label={t("fillOf", { name })}
                  onClick={() =>
                    task.act(
                      { warehouseId, shipmentId: id },
                      t("filled", { name }),
                    )
                  }
                >
                  {t("fill")}
                </Button>
              ) : null}
            </div>
            <ErrorNotice message={task.failure?.message ?? null} />
          </>
        ) : null
      }
    />
  );
}
