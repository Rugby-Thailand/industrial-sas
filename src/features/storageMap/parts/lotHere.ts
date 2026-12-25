import type { BoardPallet } from "../../../../convex/model/stock/board";
import { lotKey } from "../../../../convex/model/stock/receiving";
import type { Board } from "../data/useBoard";

type LotOf = Pick<BoardPallet, "productId" | "lot">;

/** Everything of a lot in this building; without a code, what has no lot. */
export const lotHere = ({ stock, unplaced }: Board, one: LotOf) =>
  [
    ...[...stock.pallets.values()].map(({ pallet }) => pallet),
    ...unplaced.waiting.filter(({ id }) => !stock.pallets.has(id)),
  ].filter(
    (pallet) => pallet.productId === one.productId && pallet.lot === one.lot,
  );

/** The first of the pallets, when all of them are of one lot. */
export const oneLot = ([first, ...others]: readonly BoardPallet[]) =>
  first?.lot &&
  others.every(
    (pallet) =>
      pallet.productId === first.productId && pallet.lot === first.lot,
  )
    ? first
    : null;

/** A lot with this code that is in the building already, with its date. */
export function lotOnBoard(board: Board, productId: string, code: string) {
  const wanted = lotKey(code);
  if (!wanted) return undefined;
  const isIt = (pallet: BoardPallet) =>
    pallet.productId === productId && lotKey(pallet.lot) === wanted;
  let found: BoardPallet | undefined;
  for (const { pallet } of board.stock.pallets.values())
    if (isIt(pallet)) {
      // Older pallets of the lot may not have its date yet.
      if (pallet.expires) return pallet;
      found ??= pallet;
    }
  const waiting = board.unplaced.waiting.filter(isIt);
  return waiting.find(({ expires }) => expires) ?? found ?? waiting[0];
}
