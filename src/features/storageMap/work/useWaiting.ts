"use client";

import { useQuery } from "@/lib/convex/react";
import {
  countRefs,
  deliveryRefs,
  moveRefs,
  problemRefs,
  shipmentRefs,
  stockProductRefs,
  transferRefs,
} from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";

const MOST_PROBLEMS = 100;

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
  const at = { warehouseId, buildingId: building.id };
  return {
    shipments: read(useQuery(shipmentRefs.list, { ...at, today })),
    deliveries: read(useQuery(deliveryRefs.list, { ...at, today })),
    coming: read(useQuery(transferRefs.coming, at)),
    keptApart: read(useQuery(deliveryRefs.keptApart, at)),
    moves: read(useQuery(moveRefs.list, at)),
    counts: read(useQuery(countRefs.open, at)),
    problems: read(useQuery(problemRefs.list, { ...at, limit: MOST_PROBLEMS })),
    low: read(useQuery(stockProductRefs.low, at)),
  };
}
type All = ReturnType<typeof useWaiting>;
export type WaitingItem<Key extends keyof All> = All[Key]["items"][number];
