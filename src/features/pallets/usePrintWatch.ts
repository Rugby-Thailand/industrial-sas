"use client";

import { useState } from "react";
import { useQuery } from "@/lib/convex/react";
import { printRefs, type PrintWatch } from "@/lib/convex/stockApi";

/** The bays, and what became of a pallet's sticker. */
export function usePrintWatch(
  warehouseId: string,
  palletId: string | undefined,
  /** Off where no bay is named: nothing is watched then. */
  on: boolean,
) {
  const answer = useQuery(
    printRefs.watch,
    on ? { warehouseId, ...(palletId ? { palletId } : {}) } : "skip",
  );
  // The last answer stands while the one for other pallets is on its way.
  const [last, setLast] = useState<PrintWatch>();
  const value = answer?.ok ? answer.value : undefined;
  if (value && value !== last) setLast(value);
  return value ?? last;
}
