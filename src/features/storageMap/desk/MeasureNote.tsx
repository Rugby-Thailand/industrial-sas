"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import type { MapMeasurement } from "../engine/types";

/**
 * What the measuring tape says. It changes with every step of the pointer, so
 * only this line listens to it and not the page.
 */
export function createTape() {
  let now: MapMeasurement | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next: MapMeasurement | null) {
      now = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
type Tape = ReturnType<typeof createTape>;

/** The length, or what to tap next, and where the pointer is. */
export function MeasureNote({ tape }: { readonly tape: Tape }) {
  const t = useTranslations("StockMap.measure");
  const format = useFormatter();
  const now = useSyncExternalStore(tape.subscribe, tape.get, tape.get);
  const metres = (value: number) =>
    format.number(value, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const points = now?.points.length ?? 0;
  const at = now?.cursor ?? now?.points.at(-1);
  return (
    <>
      {points > 1 && now?.metres != null
        ? t("length", { metres: metres(now.metres) })
        : t(points === 1 ? "second" : "first")}
      {at ? (
        <span className="ml-2 whitespace-nowrap tabular-nums">
          {t("at", { x: metres(at[0]), y: metres(at[1]) })}
        </span>
      ) : null}
    </>
  );
}
