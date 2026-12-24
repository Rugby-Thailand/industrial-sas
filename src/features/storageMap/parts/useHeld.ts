"use client";

import { useState } from "react";

/**
 * Keeps showing `value` as it was while a change is being saved. The stock is
 * live, so what is being booked would look as if somebody else took it.
 */
export function useHeld<Value>(value: Value, hold: boolean): Value {
  const [kept, setKept] = useState(value);
  if (!hold && kept !== value) setKept(value);
  return hold ? kept : value;
}
