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
  /** Only this one: another may be chosen on the device by now. */
  const forget = useCallback(
    (name: Name, value: string) => {
      if (memory.read(warehouseId)[name] === value)
        remember({ [name]: null } as Partial<typeof choice>);
    },
    [memory, warehouseId, remember],
  );
  return [choice, remember, forget] as const;
}
