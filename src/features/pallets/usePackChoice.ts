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
  return [choice, remember] as const;
}
