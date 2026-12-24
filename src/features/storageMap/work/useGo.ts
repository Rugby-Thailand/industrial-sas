"use client";

import { useMemo } from "react";
import { useConvex } from "@/lib/convex/react";
import { lotRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import type { DeskPage } from "../desk/pages";

const NONE: ReadonlySet<string> = new Set();

/** Opens the page of a thing, with the right pallets or spots ticked. */
export function useGo() {
  const { open, setPicked, setChosen, warehouseId, today } = useDesk();
  const convex = useConvex();
  return useMemo(
    () => ({
      spot(id: string) {
        // What is ticked belongs to the spot that was open before.
        open({ at: "spot", id }, { first: () => setPicked(NONE) });
      },
      pallet: (id: string) => open({ at: "pallet", id }),
      withPallets(page: DeskPage, ids: Iterable<string>) {
        const picked = new Set(ids);
        open(page, { first: () => setPicked(picked) });
      },
      withSpots(page: DeskPage, ids: Iterable<string>) {
        const chosen = new Set(ids);
        open(page, { first: () => setChosen(chosen) });
      },
      /** A pallet only knows the text of its lot; old ones have no page. */
      async lot(productId: string, code: string) {
        const answer = await convex
          .query(lotRefs.get, { warehouseId, code, today })
          .catch(() => null);
        const lot = answer?.ok ? answer.value : null;
        open(
          lot ? { at: "lot", id: lot.id } : { at: "product", id: productId },
        );
      },
    }),
    [open, setPicked, setChosen, convex, warehouseId, today],
  );
}
export type Go = ReturnType<typeof useGo>;
