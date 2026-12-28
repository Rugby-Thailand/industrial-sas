"use client";

import { useState } from "react";
import { useStockCommand } from "@/features/storageKit";
import { moveRefs } from "@/lib/convex/stockApi";
import { isSame, type Known } from "./kept/useKeptStoring";

/**
 * New spots for pallets that were on their way to another one already: once
 * such a pallet is there, the next scan of the new spot moves it. The storing
 * page has this for all its pallets, so an answer also arrives when the page
 * went on to the next one.
 */
export function useCorrections(warehouseId: string) {
  // The page of the pallet holds the person as long as it is on the screen.
  const command = useStockCommand(moveRefs.moveNow, undefined, {
    holds: false,
  });
  /** Their new spot has to be scanned again. */
  const [late, setLate] = useState<readonly Known[]>([]);
  const [last, setLast] = useState<{
    readonly pallet: Known;
    readonly spot: Known;
  }>();
  const note = (pallet: Known, isLate: boolean) =>
    setLate((all) => [
      ...all.filter((one) => !isSame(one, pallet)),
      ...(isLate ? [pallet] : []),
    ]);
  const failure =
    command.failure && last
      ? { ...last, message: command.failure.message }
      : undefined;
  return {
    busy: command.busy,
    isLate: (pallet: Known) => late.some((one) => isSame(one, pallet)),
    note,
    /** Where this pallet is being moved to, until the answer is here. */
    goesTo: (pallet: Known) =>
      command.busy && last && isSame(last.pallet, pallet)
        ? last.spot
        : undefined,
    /** Which one was not moved, and why. */
    failure,
    /** Somebody saw on the page of this pallet that it was not moved. */
    seen(pallet: Known) {
      if (failure && isSame(failure.pallet, pallet)) command.clear();
    },
    move(
      pallet: Known & { readonly id: string },
      spot: Known & { readonly id: string },
      buildingId: string,
    ) {
      setLast({ pallet, spot });
      note(pallet, false);
      command.run(
        {
          warehouseId,
          buildingId,
          palletIds: [pallet.id],
          locationId: spot.id,
          scanned: "SCAN",
        },
        () => {},
        () => note(pallet, true),
      );
    },
  };
}
export type Corrections = ReturnType<typeof useCorrections>;
