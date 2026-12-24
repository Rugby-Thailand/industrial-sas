"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { hitOf } from "../desk/search";
import { handProblem } from "./shipDraft";

/**
 * Picks pallets for the shipment by a click on the map or by their label. A
 * second click leaves the pallet out again. What cannot leave says why.
 */
export function useByHandPick({
  byHand,
  onByHand,
  booked,
  shipmentId,
}: {
  readonly byHand: readonly string[];
  readonly onByHand: (byHand: readonly string[]) => void;
  /** Pallets the system picked for a product. */
  readonly booked: ReadonlySet<string>;
  readonly shipmentId: string | undefined;
}): Required<Pick<MapLayer, "onPick" | "onCode">> {
  const t = useTranslations("StockTrade.ship");
  const map = useTranslations("StockMap");
  const { errorText } = useStockTexts();
  const { board, today, tell } = useDesk();
  const { stock } = board;
  const pick = useCallback(
    (id: string, again: "remove" | "keep") => {
      const placed = stock.pallets.get(id);
      if (!placed) return;
      const pallet = placed.pallet.code;
      if (byHand.includes(id)) {
        if (again === "remove") onByHand(byHand.filter((one) => one !== id));
        else tell({ text: t("alreadyIn", { pallet }) });
      } else if (booked.has(id)) tell({ text: t("alreadyIn", { pallet }) });
      else {
        const problem = handProblem(placed, { today, shipmentId });
        if (problem) tell({ text: errorText(problem, { pallet }) });
        else onByHand([...byHand, id]);
      }
    },
    [stock, byHand, onByHand, booked, today, shipmentId, tell, errorText, t],
  );
  const onPick = useCallback<NonNullable<MapLayer["onPick"]>>(
    (code, { palletId }) => {
      const seats = (code && stock.byCode.get(code)?.seats) || [];
      const here = seats.filter(({ state }) => state === "stored");
      const id =
        palletId ?? (here.length === 1 ? here[0]!.pallet.id : undefined);
      if (id !== undefined) pick(id, "remove");
      else if (here.length)
        tell({ text: t("whichPallet", { spot: code ?? "" }) });
      // Also for an empty spot: opening it would leave the form.
      return true;
    },
    [stock, pick, tell, t],
  );
  const onCode = useCallback(
    (text: string) => {
      const hit = hitOf(stock, text);
      if (!hit && stock.loading) {
        tell({ text: map("stockLoading") });
        return true;
      }
      if (hit?.kind !== "pallet") return false;
      pick(hit.id, "keep");
      return true;
    },
    [stock, pick, tell, map],
  );
  return { onPick, onCode };
}
