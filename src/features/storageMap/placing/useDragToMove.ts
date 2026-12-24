"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useCan } from "@/hooks/useCan";
import { roomIn } from "../../../../convex/model/stock/fit";
import type { PlacedPallet } from "../data/boardStock";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { refusalError, withAllAbove } from "./plan";
import { conditionReader } from "./usePlaceChoice";

/** The part of a map layer that drags pallets. */
type Dragging = {
  readonly [Part in "canDrag" | "dragText" | "onDropPallet"]: NonNullable<
    MapLayer[Part]
  >;
};

/**
 * Dragging a pallet of the selected spot to another one opens the page Move
 * with that spot. What stands on it goes along, and so do ticked pallets when
 * the dragged one is among them. For the layer of the map's frame.
 */
export function useDragToMove(): Dragging {
  const t = useTranslations("StockPlacing.drag");
  const { errorText } = useStockTexts();
  const { board, picked, setPicked, open, tell } = useDesk();
  const mayMove = useCan("stock", "movePallets");
  return useMemo(() => {
    const { stock, products } = board;
    const conditionOf = conditionReader(products);
    const going = (palletId: string): PlacedPallet[] | null => {
      const ids = picked.has(palletId) ? [...picked] : [palletId];
      const placed = ids.flatMap((id) => {
        const item = stock.pallets.get(id);
        return item?.seat.state === "stored" ? [item] : [];
      });
      return placed.length ? withAllAbove(placed, stock.pallets) : null;
    };
    const outcome = (palletId: string, code: string) => {
      const placed = going(palletId);
      const to = stock.byCode.get(code);
      if (!placed || !to) return null;
      const pallets = placed.map(({ pallet }) => pallet);
      const { refusal } = roomIn(to, pallets, conditionOf);
      const error = refusal && refusalError(refusal, code);
      return {
        to,
        ids: pallets.map((pallet) => pallet.id),
        refused: error && errorText(error.code, error.values),
      };
    };
    return {
      canDrag(palletId) {
        const item = stock.pallets.get(palletId);
        return (
          mayMove &&
          item?.seat.state === "stored" &&
          !item.seat.move &&
          !item.at.counting &&
          going(palletId) !== null
        );
      },
      dragText(palletId, toCode) {
        const over = toCode === null ? null : outcome(palletId, toCode);
        if (!over) return { text: t("start"), refused: false };
        return over.refused === undefined
          ? {
              text: t("to", { count: over.ids.length, spot: toCode! }),
              refused: false,
            }
          : { text: over.refused, refused: true };
      },
      onDropPallet(palletId, from, toCode) {
        // Back where it came from: somebody changed their mind.
        if (from === toCode) return;
        const over = outcome(palletId, toCode);
        if (!over) return;
        if (over.refused !== undefined) {
          tell({ text: over.refused });
          return;
        }
        open(
          { at: "move", id: over.to.place.id },
          { first: () => setPicked(new Set(over.ids)) },
        );
      },
    };
  }, [board, picked, setPicked, open, tell, mayMove, t, errorText]);
}
