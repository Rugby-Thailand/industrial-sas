"use client";

import { useEffect, useMemo, useRef } from "react";
import { useConvex } from "@/lib/convex/react";
import { lotRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import type { DeskPage } from "../desk/pages";
import { lotHere } from "./lotHere";
import { useRights } from "./useRights";

const NONE: ReadonlySet<string> = new Set();

/** Opens the page of a thing, with the right pallets or spots ticked. */
export function useGo() {
  const { board, open, setPicked, setChosen, warehouseId, today } = useDesk();
  const { approve } = useRights();
  const convex = useConvex();
  const asking = useRef(0);
  useEffect(
    () => () => {
      asking.current += 1;
    },
    [warehouseId],
  );
  return useMemo(
    () => ({
      spot(id: string) {
        // What is ticked belongs to the spot that was open before.
        open({ at: "spot", id }, { first: () => setPicked(NONE) });
      },
      pallet: (id: string) => open({ at: "pallet", id }),
      withPallets(page: DeskPage, ids: Iterable<string>) {
        const picked = new Set(ids);
        open(page, { first: () => setPicked(picked) });
      },
      withSpots(page: DeskPage, ids: Iterable<string>) {
        const chosen = new Set(ids);
        open(page, { first: () => setChosen(chosen) });
      },
      /**
       * A pallet only knows the text of its lot, or has none. Those from
       * before lots were kept have no page: give them a lot, who may do that.
       * `ids` are the pallets of the row that was tapped, else all of the lot.
       */
      async lot(productId: string, code: string, ids?: readonly string[]) {
        const mine = ++asking.current;
        const answer =
          code === ""
            ? null
            : await convex
                .query(lotRefs.get, { warehouseId, code, today })
                .catch(() => null);
        if (mine !== asking.current) return;
        const lot = answer?.ok ? answer.value : null;
        // The same text can be the lot of another product.
        if (lot?.code === code && lot.product.productId === productId)
          return open({ at: "lot", id: lot.id });
        if (!approve || (answer === null && code !== ""))
          return open({ at: "product", id: productId });
        const pallets =
          ids ?? lotHere(board, { productId, lot: code }).map(({ id }) => id);
        // Without a lot they may be of several, so the form lists them and
        // somebody picks those with the same label.
        const none = code === "" && pallets.length > 1;
        open(
          { at: "setLot", ...(code === "" ? { id: productId } : {}) },
          { first: () => setPicked(none ? NONE : new Set(pallets)) },
        );
      },
    }),
    [board, approve, open, setPicked, setChosen, convex, warehouseId, today],
  );
}
