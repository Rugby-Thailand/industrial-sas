"use client";

import { useCallback } from "react";
import { packMemory } from "./packMemory";
import { useDeviceChoice } from "./useDeviceChoice";

/** The job and the building this device packs in. They stay on the device. */
export function usePackChoice(warehouseId: string) {
  const [choice, remember, forget] = useDeviceChoice(packMemory, warehouseId);
  const forgetJob = useCallback(
    (jobId: string) => forget("jobId", jobId),
    [forget],
  );
  return [choice, remember, forgetJob] as const;
}
