"use client";

import { useMemo } from "react";
import { useConvex, useQuery } from "@/lib/convex/react";
import { historyRefs, palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { PlacedPallet } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import { useDesk, useMapLayer } from "../desk/DeskContext";

/** A pallet of this building, on a spot or waiting for one. */
export function palletOf(
  board: Board,
  id: string | undefined,
):
  | { readonly pallet: BoardPallet; readonly placed?: PlacedPallet | undefined }
  | undefined {
  const placed = id === undefined ? undefined : board.stock.pallets.get(id);
  if (placed) return { pallet: placed.pallet, placed };
  const pallet = board.unplaced.waiting.find((one) => one.id === id);
  return pallet && { pallet };
}

/** The map shows where the pallets of the page stand. */
export function useSpotsOnMap(pallets: readonly BoardPallet[]) {
  const { stock } = useDesk().board;
  const spots = pallets.flatMap(
    ({ id }) => stock.pallets.get(id)?.at.place.code ?? [],
  );
  // The camera only moves when the spots are others.
  const key = [...new Set(spots)].join("\n");
  useMapLayer(
    useMemo(() => (key ? { selected: key.split("\n") } : null), [key]),
  );
}

/** The jobs that share a pallet, with their pieces. Empty: at most one has it. */
export function useShares({ id, ofJob }: BoardPallet) {
  const { warehouseId } = useDesk();
  const answer = useQuery(
    palletRefs.pallet,
    ofJob ? { warehouseId, palletId: id } : "skip",
  );
  return (answer?.ok ? answer.value?.job?.shares : null) ?? [];
}

/** The pallets a change was about, such as those it made. */
export function usePalletsOf() {
  const convex = useConvex();
  const { warehouseId } = useDesk();
  return async (historyId: string | undefined): Promise<readonly string[]> => {
    if (historyId === undefined) return [];
    try {
      const answer = await convex.query(historyRefs.entry, {
        warehouseId,
        historyId,
      });
      return answer.ok
        ? (answer.value?.pallets ?? []).map((pallet) => pallet.id)
        : [];
    } catch {
      // The change is saved; only the way on to its pallets is lost.
      return [];
    }
  };
}
