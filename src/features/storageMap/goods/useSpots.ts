"use client";

import { useEffect, useMemo, useRef } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { businessDate } from "../../../../convex/model/finishedGoods/dailyHistory";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import {
  leaveOrder,
  leavesAt,
  roundPieces,
} from "../../../../convex/model/stock/shipping";
import { useDesk, useMapLayer } from "../desk/DeskContext";

export interface Spot {
  readonly id: string;
  readonly code: string;
  readonly pallets: readonly BoardPallet[];
  readonly pieces: number;
  /** Something on it can leave now. */
  readonly leaves: boolean;
}

/** The day at the warehouse of a moment. */
export function useDayOf() {
  const timezone = useWorkspace().organization?.timezone;
  return useMemo(() => (at: number) => businessDate(timezone, at), [timezone]);
}

/**
 * The spots of a product, or of one lot of it, in the order they should
 * leave. Spots nothing can leave from now come last.
 */
export function useSpots(productId: string, lot?: string): readonly Spot[] {
  const { board, today } = useDesk();
  const dayOf = useDayOf();
  const { places } = board.stock;
  return useMemo(() => {
    const isOne = (pallet: BoardPallet) =>
      pallet.productId === productId &&
      (lot === undefined || pallet.lot === lot);
    const here = places.flatMap((state) => {
      const pallets = state.seats
        .filter((seat) => seat.state !== "target" && isOne(seat.pallet))
        .map(({ pallet }) => pallet);
      if (!pallets.length) return [];
      const first = pallets
        .map((pallet) => leavesAt(pallet, dayOf))
        .reduce((a, b) => (a < b ? a : b));
      return [{ state, pallets, first }];
    });
    const turn = new Map<string, number>();
    for (const { place, seat } of leaveOrder(
      here.map(({ state }) => state),
      { productId, today, dayOf },
    ))
      if (isOne(seat.pallet) && !turn.has(place.place.id))
        turn.set(place.place.id, turn.size);
    const turnOf = (id: string) => turn.get(id) ?? turn.size;
    return here
      .sort(
        (a, b) =>
          turnOf(a.state.place.id) - turnOf(b.state.place.id) ||
          (a.first < b.first ? -1 : a.first > b.first ? 1 : 0),
      )
      .map(({ state, pallets }) => ({
        id: state.place.id,
        code: state.place.code,
        pallets,
        pieces: roundPieces(
          pallets.reduce((sum, { pieces }) => sum + pieces, 0),
        ),
        leaves: turn.has(state.place.id),
      }));
  }, [places, productId, lot, today, dayOf]);
}

/** Only these spots keep their colour, and the map turns to them once. */
export function useSpotsLit(spots: readonly Spot[], legend: string) {
  const { show } = useDesk();
  const layer = useMemo(
    () =>
      spots.length
        ? {
            filter: {
              places: new Set(spots.map(({ code }) => code)),
              pallets: new Set(
                spots.flatMap(({ pallets }) => pallets.map(({ id }) => id)),
              ),
            },
            legend,
          }
        : null,
    [spots, legend],
  );
  useMapLayer(layer);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || !spots.length) return;
    shown.current = true;
    show(spots.map(({ code }) => code));
  }, [spots, show]);
}
