"use client";

import { useState } from "react";

/**
 * What somebody typed on a record that others change too. Nothing typed shows
 * what is saved, live. Typed work stays through every change of the record,
 * and `behind` says that somebody else saved since.
 */
export function useSavedDraft<Value>(saved: Value, revision: number) {
  const [typed, setTyped] = useState<{
    readonly value: Value;
    readonly revision: number;
  } | null>(null);
  const value = typed?.value ?? saved;
  return {
    value,
    dirty: typed !== null,
    /** For `expectedRevision`. */
    revision: typed?.revision ?? revision,
    behind: typed !== null && typed.revision < revision,
    set: (change: Value | ((now: Value) => Value)) =>
      setTyped((now) => ({
        value:
          typeof change === "function"
            ? (change as (now: Value) => Value)(now?.value ?? saved)
            : change,
        revision: now?.revision ?? revision,
      })),
    /** `sent` is saved as `at`; what was typed after it stays typed. */
    saved: (sent: Value, at: number) =>
      setTyped((now) =>
        now === null || now.value === sent
          ? null
          : { value: now.value, revision: at },
      ),
    discard: () => setTyped(null),
    /** Go on with mine, over what somebody else saved. */
    keepMine: () => setTyped((now) => now && { ...now, revision }),
    /** Put back a value from before, as unsaved or as nothing typed. */
    snapshot: () => {
      const before = typed;
      return () => setTyped(before);
    },
  };
}
export type SavedDraft<Value> = ReturnType<typeof useSavedDraft<Value>>;
