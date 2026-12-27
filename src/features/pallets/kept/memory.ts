import type { KeptScan } from "@/lib/browser/scanOutbox";
import type { StockRefusal } from "@/features/storageKit";

/**
 * What a tab knows of the scans it keeps and never writes on the phone:
 * quantities, and answers that can name a customer.
 */

/** By the request: it was handed over already, and its answer will come. */
export const pending = new Map<string, Promise<unknown>>();
/** By the scan. */
export const numbers = new Map<string, Readonly<Record<string, number>>>();
/** By the request: why it was not done. */
export const refusals = new Map<string, StockRefusal>();

/** The numbers of the pallets and spots this tab has seen, by their ID. */
const names = new Map<string, string>();
export const nameOf = (id: string | undefined) =>
  id === undefined ? undefined : names.get(id);
export function learn(
  known: Iterable<
    { readonly id: string; readonly code: string } | null | undefined
  >,
) {
  for (const one of known) if (one) names.set(one.id, one.code);
}

/** A kept scan arrived. */
export interface Sent {
  readonly scan: KeptScan;
  /** The truck, or the pallet that was stored. */
  readonly documentId: string;
}
const listeners = new Set<(sent: Sent) => void>();
export function onSent(listener: (sent: Sent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const tellSent = (sent: Sent) =>
  listeners.forEach((listener) => listener(sent));

/** Why this phone stopped a scan by itself, next to the codes of the server. */
export const NOT_FOUND = "KEPT_NOT_FOUND";
export const NUMBER_LOST = "KEPT_NUMBER_LOST";
export const SOME_STAYED = "KEPT_SOME_STAYED";
export const NO_ANSWER = "KEPT_NO_ANSWER";
