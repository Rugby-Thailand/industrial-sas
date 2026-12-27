"use client";

import { useCallback, useState } from "react";
import type { DeviceMemory } from "./deviceMemory";

/** What a device keeps, and a way to change a part of it. */
export function useDeviceChoice<Name extends string>(
  memory: DeviceMemory<Name>,
  warehouseId: string,
) {
  const [choice, setChoice] = useState(() => memory.read(warehouseId));
  const remember = useCallback(
    (change: Partial<typeof choice>) => {
      const next = { ...memory.read(warehouseId), ...change };
      memory.write(warehouseId, next);
      setChoice(next);
    },
    [memory, warehouseId],
  );
  return [choice, remember] as const;
}
