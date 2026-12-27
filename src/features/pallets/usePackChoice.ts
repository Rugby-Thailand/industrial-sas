"use client";

import { useCallback, useState } from "react";
import { readPackChoice, writePackChoice, type PackChoice } from "./packMemory";

/** The job and the building this device packs in. They stay on the device. */
export function usePackChoice(warehouseId: string) {
  const [choice, setChoice] = useState(() => readPackChoice(warehouseId));
  const remember = useCallback(
    (change: Partial<PackChoice>) => {
      const next = { ...readPackChoice(warehouseId), ...change };
      writePackChoice(warehouseId, next);
      setChoice(next);
    },
    [warehouseId],
  );
  /** Only this job: another one may be chosen on the device by now. */
  const forget = useCallback(
    (jobId: string) => {
      if (readPackChoice(warehouseId).jobId === jobId)
        remember({ jobId: null });
    },
    [warehouseId, remember],
  );
  return [choice, remember, forget] as const;
}
