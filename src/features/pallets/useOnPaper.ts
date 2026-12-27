"use client";

import type { StockFailure } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";

/**
 * The number of a job that cannot be added while its old sheets are in stock,
 * for who may change those into pallets.
 */
export function useOnPaper(failure: StockFailure | undefined) {
  const mayTake = useCan("scanRecords", "update");
  const number =
    failure?.code === "JOB_HAS_SHEETS" ? failure.values?.number : undefined;
  return mayTake && number !== undefined ? String(number) : undefined;
}
