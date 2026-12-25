"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { countRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { useStockTask } from "./useStockTask";
import { inWalkingOrder } from "./walk";

/** Starts a count in one press; a spot that is in one already goes on there. */
export function useStartCount() {
  const t = useTranslations("StockMap.counting");
  const { board, building, open, warehouseId, tell } = useDesk();
  const task = useStockTask(countRefs.startOne);
  const round = useStockTask(countRefs.start);
  const refused = task.failure?.message ?? round.failure?.message;
  const { clear } = task;
  const { clear: clearRound } = round;
  useEffect(() => {
    if (refused === undefined) return;
    tell({ text: refused });
    clear();
    clearRound();
  }, [refused, tell, clear, clearRound]);
  return {
    busy: task.busy || round.busy,
    /** The spots that waited longest, counted the way the settings say. */
    startDue(placeIds: readonly string[]) {
      const { byId, byCode } = board.stock;
      const codes = placeIds.flatMap((id) => byId.get(id)?.place.code ?? []);
      const ids = inWalkingOrder(board.layout, codes).flatMap(
        (code) => byCode.get(code)?.place.id ?? [],
      );
      round.send(
        {
          warehouseId,
          buildingId: building.id,
          scope: { kind: "DUE" },
          locationIds: ids,
          blind: board.rules.blindCounts,
          still: true,
        },
        t("round", { count: ids.length }),
        ({ documentId }) => open({ at: "count", id: documentId }),
      );
    },
    start(placeId: string) {
      const line = board.marks.counting.find((one) => one.placeId === placeId);
      if (line) return open({ at: "count", id: line.countId, tab: placeId });
      task.send(
        { warehouseId, locationId: placeId },
        t("one", {
          spot: board.stock.byId.get(placeId)?.place.code ?? "",
        }),
        ({ documentId }) => open({ at: "count", id: documentId, tab: placeId }),
      );
    },
  };
}
