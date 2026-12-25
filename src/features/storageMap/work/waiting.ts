/**
 * What the map itself knows about work that waits: pallets without a spot,
 * places that are due for a count, goods that expired. Nothing here is asked
 * from the server.
 */
import type {
  BoardPallet,
  PlaceState,
} from "../../../../convex/model/stock/board";
import { daysLeft } from "../../../../convex/model/stock/leave";
import type { Board } from "../data/useBoard";
import { daysInStock } from "../engine";
import { groupBy } from "../parts/groupBy";
import { dueHere, type Clock, type Due } from "../parts/useDue";

/** Pallets that wait for the same thing. */
export interface PalletGroup {
  /** The product, lot, reason or place they have in common. */
  readonly key: string;
  readonly pallets: readonly BoardPallet[];
}
export const palletsOf = (groups: readonly PalletGroup[]) =>
  groups.reduce((sum, { pallets }) => sum + pallets.length, 0);
export interface ReservedGroup extends PalletGroup {
  readonly place: PlaceState;
}
export interface BoardWork {
  /** Measured, by product. */
  readonly unplaced: readonly PalletGroup[];
  readonly unmeasured: readonly PalletGroup[];
  /** A place is kept, by place. */
  readonly reserved: readonly ReservedGroup[];
  /** By lot, the first to expire first. */
  readonly expired: readonly PalletGroup[];
  readonly expiring: readonly PalletGroup[];
  /** By reason. */
  readonly onHold: readonly PalletGroup[];
  /** By product, the oldest first. */
  readonly old: readonly PalletGroup[];
  /** Places with stock that nobody counted for a while. */
  readonly due: Due["due"];
  /** The ones that waited longest: a count starts with these. */
  readonly longest: Due["longest"];
}

const groupsOf = (
  pallets: Iterable<BoardPallet>,
  keyOf: (pallet: BoardPallet) => string,
): PalletGroup[] =>
  [...groupBy(pallets, keyOf)].map(([key, group]) => ({ key, pallets: group }));

const byProduct = ({ productId }: BoardPallet) => productId;
/** Two products may have a lot of the same name. */
const byLot = ({ productId, lot }: BoardPallet) => `${productId}|${lot}`;
const firstDay = ({ pallets }: PalletGroup) =>
  pallets.reduce(
    (first, { expires = "" }) => (expires < first ? expires : first),
    "9999",
  );
const byDay = (a: PalletGroup, b: PalletGroup) =>
  firstDay(a) < firstDay(b) ? -1 : firstDay(a) > firstDay(b) ? 1 : 0;
export const oldest = ({ pallets }: Pick<PalletGroup, "pallets">) =>
  Math.min(...pallets.map(({ since }) => since));

export function boardWork(
  board: Pick<Board, "stock" | "unplaced" | "rules" | "marks">,
  { today, now, dayOf }: Clock & { readonly today: string },
): BoardWork {
  const { stock, unplaced, rules } = board;
  const placed = [...stock.pallets.values()];
  const stored = placed.flatMap(({ pallet, seat }) =>
    seat.state === "stored" ? [pallet] : [],
  );
  const here = [...placed.map(({ pallet }) => pallet), ...unplaced.waiting];
  const expired: BoardPallet[] = [];
  const expiring: BoardPallet[] = [];
  for (const pallet of here) {
    const left = daysLeft(pallet, today);
    if (left === null || left > rules.expirySoonDays) continue;
    (left < 0 ? expired : expiring).push(pallet);
  }
  const reserved = groupBy(
    placed.filter(({ seat }) => seat.state === "reserved"),
    ({ at }) => at.place.id,
  );
  const { due, longest } = dueHere(board, { now, dayOf });
  return {
    unplaced: groupsOf(
      unplaced.waiting.filter(({ h }) => h !== null),
      byProduct,
    ),
    unmeasured: groupsOf(
      unplaced.waiting.filter(({ h }) => h === null),
      byProduct,
    ),
    reserved: [...reserved].map(([key, group]) => ({
      key,
      place: group[0]!.at,
      pallets: group.map(({ pallet }) => pallet),
    })),
    expired: groupsOf(expired, byLot).sort(byDay),
    expiring: groupsOf(expiring, byLot).sort(byDay),
    onHold: groupsOf(
      here.filter(({ hold }) => hold !== undefined),
      ({ hold }) => hold!,
    ),
    old: groupsOf(
      stored.filter(
        (pallet) => daysInStock(pallet.since, now) >= rules.oldDays,
      ),
      byProduct,
    ).sort((a, b) => oldest(a) - oldest(b)),
    due,
    longest,
  };
}
