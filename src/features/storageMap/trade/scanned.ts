/** Which pallet of a list a scanned or typed code names. */
import type { BoardStock } from "../data/boardStock";
import { hitOf } from "../desk/search";

/**
 * The same reading of labels and short codes as in the search box, for
 * pallets that are not in the open building, or only some of those that are.
 */
export function palletIn<
  Pallet extends { readonly id: string; readonly code: string },
>(pallets: readonly Pallet[], text: string): Pallet | undefined {
  const known = new Map(pallets.map((pallet) => [pallet.id, { pallet }]));
  const hit = hitOf(
    // Of a pallet it reads the id and the code only.
    { byId: NONE, byCode: NONE, pallets: known as never },
    text,
  );
  return hit?.kind === "pallet" ? known.get(hit.id)?.pallet : undefined;
}
const NONE: BoardStock["byId"] = new Map();
