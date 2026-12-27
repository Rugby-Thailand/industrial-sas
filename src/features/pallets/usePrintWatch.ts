"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@/lib/convex/react";
import { printRefs, type PrintWatch } from "@/lib/convex/stockApi";

/** How often "is that station open" is asked again. */
const ASK_AGAIN_MS = 10_000;

/**
 * Which bays have an open station, and what became of a pallet's sticker.
 * A station that dies writes nothing, so the question is asked again.
 */
export function usePrintWatch(
  warehouseId: string,
  palletId: string | undefined,
  /** Off where no bay is named: nothing is watched then. */
  on: boolean,
) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((now) => now + 1), ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [on]);
  const answer = useQuery(
    printRefs.watch,
    on ? { warehouseId, tick, ...(palletId ? { palletId } : {}) } : "skip",
  );
  // The last answer stands while the next one is on its way.
  const [last, setLast] = useState<PrintWatch>();
  const value = answer?.ok ? answer.value : undefined;
  if (value && value !== last) setLast(value);
  return value ?? last;
}
