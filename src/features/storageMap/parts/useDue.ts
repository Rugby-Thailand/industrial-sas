"use client";

import { useMemo } from "react";
import type { IsoDate } from "../../../../convex/model/hr/calendar";
import { dueOf } from "../../../../convex/model/stock/counting";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { useDayOf } from "./useDayOf";

export interface Clock {
  readonly now: number;
  /** The day of an instant at the warehouse. */
  readonly dayOf: (at: number) => IsoDate;
}
export type Due = ReturnType<typeof dueHere>;

/**
 * Spots with stock that were never counted or not for a while. What somebody
 * is counting already is only among them when it is asked for.
 */
export function dueHere(
  { stock, marks, rules }: Pick<Board, "stock" | "marks" | "rules">,
  { now, dayOf }: Clock,
  { counting = false }: { readonly counting?: boolean } = {},
) {
  const busy = new Set<string>(
    counting ? [] : marks.counting.map(({ placeId }) => placeId),
  );
  const used = stock.places.filter(({ seats }) =>
    seats.some(({ state }) => state === "stored"),
  );
  return {
    ...dueOf(
      used.flatMap(({ place: { id }, settings: { countedAt } }) =>
        busy.has(id)
          ? []
          : [
              {
                placeId: id,
                ...(countedAt === undefined
                  ? {}
                  : { countedOn: dayOf(countedAt) }),
              },
            ],
      ),
      dayOf(now),
      rules.countEveryDays,
    ),
    /** Spots with stock. */
    inUse: used.length,
  };
}

/** Undefined while the stock is still coming in. */
export function useDue({ counting = false } = {}): Due | undefined {
  const { board, now } = useDesk();
  const dayOf = useDayOf();
  return useMemo(
    () =>
      board.stock.loading
        ? undefined
        : dueHere(board, { now, dayOf }, { counting }),
    [board, now, dayOf, counting],
  );
}
