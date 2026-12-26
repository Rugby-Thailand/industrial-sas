"use client";

import { useEffect, useState } from "react";

/** A value once it stopped changing, for a question asked while typing. */
export function useSettled<Value>(value: Value, key: string, ms = 300): Value {
  const [settled, setSettled] = useState({ key, value });
  useEffect(() => {
    if (settled.key === key) return;
    const timer = setTimeout(() => setSettled({ key, value }), ms);
    return () => clearTimeout(timer);
  }, [key, ms, settled.key, value]);
  return settled.value;
}
