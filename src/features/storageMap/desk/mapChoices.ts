"use client";

import { useSyncExternalStore } from "react";
import { preferences } from "@/lib/browser/storage";
import type { MapMode, MapShow, MapView } from "../engine/types";

/** How a person likes the map. Kept in their browser, for every building. */
export interface MapChoices {
  readonly view: MapView;
  readonly mode: MapMode;
  readonly show: MapShow;
}

const KEY = "storage-map:choices:1";
const START: MapChoices = {
  view: "3d",
  mode: "stock",
  show: { names: true, sizes: true, areas: true },
};
const MODES: readonly MapMode[] = ["stock", "fullness", "age", "expiry"];

/** Anything unknown in the browser's copy falls back to the start value. */
export function decodeChoices(value: unknown): MapChoices {
  const kept = (value ?? {}) as Partial<MapChoices>;
  const show = (kept.show ?? {}) as Partial<MapShow>;
  return {
    view: kept.view === "2d" ? "2d" : "3d",
    mode: MODES.find((mode) => mode === kept.mode) ?? START.mode,
    show: {
      names: show.names !== false,
      sizes: show.sizes !== false,
      areas: show.areas !== false,
    },
  };
}

let current: MapChoices | undefined;
const listeners = new Set<() => void>();
const read = () =>
  (current ??= preferences.read(KEY, (value) => decodeChoices(value), START));
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function changeMapChoices(change: Partial<MapChoices>) {
  current = { ...read(), ...change };
  preferences.write(KEY, current);
  for (const listener of listeners) listener();
}

export const useMapChoices = (): MapChoices =>
  useSyncExternalStore(subscribe, read, () => START);
