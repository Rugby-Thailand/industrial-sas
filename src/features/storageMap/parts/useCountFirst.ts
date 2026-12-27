"use client";

import { useRouter } from "@/i18n/navigation";
import { useConvex, useQuery } from "@/lib/convex/react";
import { guardedNavigate } from "@/lib/navigationGuard";
import { palletRefs } from "@/lib/convex/stockApi";
import { palletStorePath } from "@/lib/storageMapPaths";
import { leavePicked } from "../desk/leftPicked";
import { useDesk } from "../desk/DeskContext";

/**
 * Where checking the count is a must, a pallet from the bay gets its first
 * spot only with its number. The map has nowhere to say it, so it leads to the
 * storing page of the pallet.
 */
export function useCountFirst() {
  const { board, warehouseId, picked } = useDesk();
  const convex = useConvex();
  const router = useRouter();
  const must = board.rules.flow.count === "must";
  const open = (palletId: string, spot: string | undefined) => {
    leavePicked(picked);
    guardedNavigate(() => router.push(palletStorePath({ palletId, spot })));
  };
  return {
    must,
    open,
    /** Asked before anything is tried. */
    async needed(palletId: string) {
      const answer = await convex
        .query(palletRefs.pallet, { warehouseId, palletId })
        .catch(() => null);
      return Boolean(answer?.ok && answer.value?.uncounted);
    },
  };
}

/** Whether this one pallet still has to be counted. */
export function useUncounted(palletId: string | undefined) {
  const { board, warehouseId } = useDesk();
  const answer = useQuery(
    palletRefs.pallet,
    board.rules.flow.count === "must" && palletId !== undefined
      ? { warehouseId, palletId }
      : "skip",
  );
  return Boolean(answer?.ok && answer.value?.uncounted);
}
