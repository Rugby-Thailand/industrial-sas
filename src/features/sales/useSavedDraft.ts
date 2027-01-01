"use client";

import { useState } from "react";

/** The same words and numbers, in whatever order they were put in. */
const contentOf = (value: unknown) =>
  JSON.stringify(value, (_, part: unknown) =>
    part !== null && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

/**
 * What somebody typed on a record that others change too. Nothing typed shows
 * what is saved, live. Typed work stays through every change of the record,
 * and `behind` says that somebody else saved since. Typed back to what is
 * saved is nothing typed.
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
      setTyped((now) => {
        const value =
          typeof change === "function"
            ? (change as (now: Value) => Value)(now?.value ?? saved)
            : change;
        return contentOf(value) === contentOf(saved)
          ? null
          : { value, revision: now?.revision ?? revision };
      }),
    /** `sent` is saved as `at`; what was typed after it stays typed. */
    saved: (sent: Value, at: number) =>
      setTyped((now) =>
        now === null || now.value === sent
          ? null
          : { value: now.value, revision: at },
      ),
    discard: () => setTyped(null),
    /** This page itself moved the record to `next`, leaving typed work unsaved. */
    at: (next: number) => setTyped((now) => now && { ...now, revision: next }),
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
