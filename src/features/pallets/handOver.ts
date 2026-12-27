/**
 * A pallet that the floor's start page could not put on the truck by itself,
 * on its way to the loading page. It is kept in memory and taken once, so that
 * no address and no reload ever changes the stock.
 */
interface Handed {
  readonly palletId: string;
  /** Its number, when its sticker was read or typed. */
  readonly scanned?: string | undefined;
}

/** The loading page opens at once, so an older one was never meant for now. */
const FRESH_MS = 30_000;
let waiting:
  (Handed & { readonly warehouseId: string; readonly at: number }) | undefined;

export function handOver(warehouseId: string, handed: Handed) {
  waiting = { ...handed, warehouseId, at: Date.now() };
}

export function takeHanded(warehouseId: string): Handed | undefined {
  const taken = waiting;
  waiting = undefined;
  return taken?.warehouseId === warehouseId && Date.now() - taken.at < FRESH_MS
    ? taken
    : undefined;
}
