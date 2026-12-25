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

/** What it was when it first was there; what comes later does not change it. */
export function useFirst<Value>(value: Value | null): Value | null {
  const [first, setFirst] = useState(value);
  if (first === null && value !== null) setFirst(() => value);
  return first ?? value;
}
