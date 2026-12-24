"use client";

import { useEffect, useState } from "react";

const PAUSE_MS = 300;

/** The text once nobody typed for a moment, for a question to the server. */
export function useHeld(text: string) {
  const [held, setHeld] = useState(text);
  useEffect(() => {
    if (text === held) return;
    const timer = setTimeout(() => setHeld(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text, held]);
  return held;
}
