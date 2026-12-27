"use client";

import { packMemory } from "./packMemory";
import { useDeviceChoice } from "./useDeviceChoice";

/** The job and the building this device packs in. They stay on the device. */
export const usePackChoice = (warehouseId: string) =>
  useDeviceChoice(packMemory, warehouseId);
