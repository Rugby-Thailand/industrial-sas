/** Most pallets, and most places, one command takes: see `stock/shared.ts`. */
export const MOST_AT_ONCE = 50;

export function inParts<T>(items: readonly T[], most = MOST_AT_ONCE): T[][] {
  return Array.from({ length: Math.ceil(items.length / most) }, (_, i) =>
    items.slice(i * most, (i + 1) * most),
  );
}
