"use client";

import { useSyncExternalStore } from "react";
import type { WarehouseOption } from "./workspace";

/**
 * The warehouse a mounted linked page is bound to, for the shell to show in
 * place of the shared selection. The newest binding wins; releasing it
 * restores the one before (nested or overlapping route transitions).
 */
const bindings: { readonly token: object; readonly value: WarehouseOption }[] =
  [];
const listeners = new Set<() => void>();
let snapshot: WarehouseOption | undefined;

function publish(): void {
  const next = bindings.at(-1)?.value;
  if (
    next?.id === snapshot?.id &&
    next?.code === snapshot?.code &&
    next?.name === snapshot?.name
  )
    return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export function bindPageWarehouse(warehouse: WarehouseOption): () => void {
  const token = {};
  bindings.push({ token, value: warehouse });
  publish();
  return () => {
    const index = bindings.findIndex((entry) => entry.token === token);
    if (index >= 0) bindings.splice(index, 1);
    publish();
  };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The linked page's warehouse, or `undefined` when the shared one applies. */
export function useBoundPageWarehouse(): WarehouseOption | undefined {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => undefined,
  );
}
