/** What somebody saw on one spot while counting it. */
import { above } from "../../../../convex/model/stock/fit";
import { expectedIn, marksOf } from "../../../../convex/model/stock/counting";
import type { PlaceState } from "../../../../convex/model/stock/board";
import type { BoardStock } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import { hitOf } from "../desk/search";
import { isRecord, isText } from "./useKept";

/** A pallet that stands here, whether the system has it here or not. */
export interface Seen {
  readonly id: string;
  readonly code: string;
  /** The building it is listed in, when that is not the open one. */
  readonly building?: string;
}
export interface Marks {
  readonly seen: readonly Seen[];
  /** Ids of pallets that should be here and are not. */
  readonly missing: readonly string[];
}
export const NO_MARKS: Marks = { seen: [], missing: [] };

export const isMarks = (value: unknown): value is Marks =>
  isRecord(value) &&
  Array.isArray(value.seen) &&
  value.seen.every(
    (one) => isRecord(one) && isText(one.id) && isText(one.code),
  ) &&
  Array.isArray(value.missing) &&
  value.missing.every(isText);

/** Notes a pallet as here, or as missing. */
export const markHere = (marks: Marks, pallet: Seen): Marks => ({
  seen: marks.seen.some(({ id }) => id === pallet.id)
    ? marks.seen
    : [...marks.seen, pallet],
  missing: marks.missing.filter((id) => id !== pallet.id),
});
export const markMissing = (marks: Marks, id: string): Marks => ({
  seen: marks.seen.filter((one) => one.id !== id),
  missing: marks.missing.includes(id) ? marks.missing : [...marks.missing, id],
});
export const unmark = (marks: Marks, id: string): Marks => ({
  seen: marks.seen.filter((one) => one.id !== id),
  missing: marks.missing.filter((one) => one !== id),
});

/** The marks against what the system has here now; that can change meanwhile. */
export function compare(state: PlaceState, { seen, missing }: Marks) {
  const expected = expectedIn(state);
  const ids = expected.map(({ id }) => id);
  const { found } = marksOf(
    ids,
    seen.map(({ id }) => id),
  );
  const gone = missing.filter((id) => ids.includes(id));
  const here = seen.filter(({ id }) => ids.includes(id));
  return {
    expected,
    missing: gone,
    found: seen.filter(({ id }) => found.includes(id)),
    /** Nobody has said yet whether these are here. */
    open: expected.filter(
      ({ id }) => !gone.includes(id) && !here.some((one) => one.id === id),
    ),
    /** How many pallets stand here after all. */
    total: here.length + found.length,
  };
}

export interface Refused {
  readonly code: string;
  readonly values: Readonly<Record<string, string>>;
}
export type Scanned =
  | { readonly kind: "place"; readonly state: PlaceState }
  | { readonly kind: "pallet"; readonly pallet: Seen }
  | { readonly kind: "refused"; readonly refused: Refused }
  /** Not in this building. The server may know it. */
  | { readonly kind: "unknown" };

/**
 * What a label or a typed code names, and why its pallet cannot be noted here.
 * The server refuses the same, but then the person stands somewhere else.
 */
export function scanned(
  { stock, unplaced }: Pick<Board, "stock" | "unplaced">,
  here: PlaceState,
  text: string,
): Scanned {
  const hit = hitOf(stock, text);
  if (hit?.kind === "place") return hit;
  const refused = (code: string, values: Refused["values"]): Scanned => ({
    kind: "refused",
    refused: { code, values },
  });
  const placed = hit ? stock.pallets.get(hit.id) : undefined;
  if (placed) {
    const { pallet, at, seat } = placed;
    const found: Scanned = {
      kind: "pallet",
      pallet: { id: pallet.id, code: pallet.code },
    };
    if (expectedIn(here).some(({ id }) => id === pallet.id)) return found;
    if (seat.move) return refused("PALLET_MOVING", { pallet: pallet.code });
    if (pallet.h === null)
      return refused("PALLET_NOT_MEASURED", { pallet: pallet.code });
    const top = seat.state === "stored" ? above(at, seat) : undefined;
    return top
      ? refused("FOUND_UNDER_ANOTHER", {
          pallet: pallet.code,
          top: top.pallet.code,
          place: at.place.code,
        })
      : found;
  }
  // Pallets that stand nowhere: they wait for a spot, or were missing.
  const loose = [...unplaced.waiting, ...unplaced.missing];
  const known = hitOf(
    {
      byId: NO_PLACES,
      byCode: NO_PLACES,
      // Of a pallet it reads the id and the code only.
      pallets: new Map(
        loose.map((pallet) => [pallet.id, { pallet }]),
      ) as unknown as BoardStock["pallets"],
    },
    text,
  );
  const one =
    known?.kind === "pallet"
      ? loose.find(({ id }) => id === known.id)
      : undefined;
  if (!one) return { kind: "unknown" };
  return one.h === null
    ? refused("PALLET_NOT_MEASURED", { pallet: one.code })
    : { kind: "pallet", pallet: { id: one.id, code: one.code } };
}
const NO_PLACES: BoardStock["byId"] = new Map();
