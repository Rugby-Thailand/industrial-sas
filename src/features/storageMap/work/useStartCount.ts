"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { countRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { useStockTask } from "../parts/useStockTask";

/** Counts one spot: goes on with the count it is in, or starts one. */
export function useStartCount() {
  const t = useTranslations("StockWork.said");
  const { board, open, warehouseId, tell } = useDesk();
  const task = useStockTask(countRefs.startOne);
  const { clear } = task;
  const refused = task.failure?.message;
  useEffect(() => {
    if (refused === undefined) return;
    tell({ text: refused });
    clear();
  }, [refused, tell, clear]);
  return {
    busy: task.busy,
    start(placeId: string) {
      const line = board.marks.counting.find((one) => one.placeId === placeId);
      if (line) return open({ at: "count", id: line.countId, tab: placeId });
      task.send(
        { warehouseId, locationId: placeId },
        t("countStarted", {
          spot: board.stock.byId.get(placeId)?.place.code ?? "",
        }),
        ({ documentId }) => open({ at: "count", id: documentId, tab: placeId }),
      );
    },
  };
}
