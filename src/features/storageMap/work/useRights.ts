"use client";

import { useCan } from "@/hooks/useCan";

/** What this person may do with the stock. A button they may not use is not shown. */
export function useRights() {
  return {
    move: useCan("stock", "movePallets"),
    goods: useCan("stock", "handleGoods"),
    count: useCan("stock", "countStock"),
    plan: useCan("stock", "planWork"),
    approve: useCan("stock", "approveStock"),
    places: useCan("stock", "changePlaces"),
  };
}
export type Rights = ReturnType<typeof useRights>;
