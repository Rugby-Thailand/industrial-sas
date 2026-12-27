"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex } from "@/lib/convex/react";
import { storingRefs, type StoreSuggestion } from "@/lib/convex/stockApi";

type Plan = NonNullable<StoreSuggestion["plan"]>;

/**
 * The spot the server thinks best for one pallet. It is asked when somebody
 * needs one, not watched, so what others store does not make every phone rank
 * the building again. It also keeps the plans of the floors it came with.
 */
export function useStoreSuggestion(about: {
  readonly warehouseId: string;
  readonly palletId: string;
  readonly buildingId?: string;
}) {
  const convex = useConvex();
  const [found, setFound] = useState<StoreSuggestion>();
  const [failed, setFailed] = useState(false);
  const [plans, setPlans] = useState<Readonly<Record<string, Plan>>>({});
  const latest = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const query = async (more: object) => {
    const answer = await convex
      .query(storingRefs.suggest, { ...about, ...more })
      .catch(() => null);
    if (!live.current) return undefined;
    const value = answer?.ok ? answer.value : null;
    const plan = value?.plan;
    if (plan) setPlans((all) => ({ ...all, [plan.floorId]: plan }));
    return value;
  };
  return {
    /** The last answer. */
    found,
    failed,
    plans,
    /** Undefined: another question was asked since, or the page is gone. */
    async ask(more: { skip?: string[]; not?: string }) {
      const turn = ++latest.current;
      const value = await query(more);
      if (value === undefined || turn !== latest.current) return undefined;
      setFailed(!value);
      if (value) setFound(value);
      return value;
    },
    /** Where the rows are around a spot that was not suggested. */
    planFor(spot: string) {
      void query({ planOf: spot });
    },
  };
}
