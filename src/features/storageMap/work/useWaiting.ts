"use client";

import { useQuery } from "@/lib/convex/react";
import { useLow } from "../data/useLow";
import { waitingQueries } from "../data/waitingQueries";
import { useDesk } from "../desk/DeskContext";

/** One list of the server. Each comes on its own, none waits for another. */
export interface Waiting<Item> {
  readonly items: readonly Item[];
  readonly loading: boolean;
  /** The request of a refusal. */
  readonly denied?: string | undefined;
  /** There are more than these. */
  readonly more: boolean;
}
type Answer<Item> =
  | {
      readonly ok: true;
      readonly value: {
        readonly items: readonly Item[];
        readonly more?: boolean;
        readonly cursor?: string | null;
      } | null;
    }
  | { readonly ok: false; readonly requestId: string }
  | undefined;

/** Always the same one: the map draws again for a new list. */
const NONE: readonly never[] = [];

function read<Item>(answer: Answer<Item>): Waiting<Item> {
  if (!answer) return { items: NONE, loading: true, more: false };
  if (!answer.ok)
    return {
      items: NONE,
      loading: false,
      denied: answer.requestId,
      more: false,
    };
  const { items = NONE, more, cursor } = answer.value ?? {};
  return { items, loading: false, more: more ?? Boolean(cursor) };
}

/** Everything of "To do" the map does not know itself. */
export function useWaiting() {
  const { warehouseId, building, today } = useDesk();
  const ask = waitingQueries({ warehouseId, buildingId: building.id }, today);
  const { shipments, deliveries, coming, keptApart } = ask;
  const { moves, counts, problems } = ask;
  return {
    shipments: read(useQuery(shipments.query, shipments.args)),
    deliveries: read(useQuery(deliveries.query, deliveries.args)),
    coming: read(useQuery(coming.query, coming.args)),
    keptApart: read(useQuery(keptApart.query, keptApart.args)),
    moves: read(useQuery(moves.query, moves.args)),
    counts: read(useQuery(counts.query, counts.args)),
    problems: read(useQuery(problems.query, problems.args)),
    low: read(useLow()),
  };
}
type All = ReturnType<typeof useWaiting>;
export type WaitingItem<Key extends keyof All> = All[Key]["items"][number];
