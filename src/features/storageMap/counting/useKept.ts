"use client";

import { useCallback, useState } from "react";
import { sessionDrafts } from "@/lib/browser/storage";

/**
 * State that outlives its page, in this tab: somebody who looks at a pallet
 * in the middle of a count, or reloads, finds their marks again. `isValue`
 * says whether what the browser kept is still what this version writes.
 */
export function useKept<T>(
  key: string,
  first: T,
  isValue: (value: unknown) => value is T,
) {
  const name = `stock-counting:${key}`;
  const [value, setValue] = useState<T>(() =>
    sessionDrafts.read(name, (kept) => (isValue(kept) ? kept : first), first),
  );
  const set = useCallback(
    (next: T) => {
      sessionDrafts.write(name, next);
      setValue(next);
    },
    [name],
  );
  /** It is saved now, or no longer wanted. */
  const forget = useCallback(() => void sessionDrafts.remove(name), [name]);
  return [value, set, forget] as const;
}

export const isText = (value: unknown): value is string =>
  typeof value === "string";
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
