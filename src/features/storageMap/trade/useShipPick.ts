"use client";

import { useMemo } from "react";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { shipmentRefs } from "@/lib/convex/stockApi";
import type { WantedLine } from "../../../../convex/model/stock/shipping";
import type { PlacedPallet } from "../data/boardStock";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { handProblem } from "./shipDraft";

type Answer = RefValue<typeof shipmentRefs.pick>;
type Plan = Extract<Answer, { readonly pallets: unknown }>;
export type PickedPallet = Plan["pallets"][number] & {
  readonly place: string;
};

const PAUSE_MS = 200;
const NO_PALLETS: readonly PickedPallet[] = [];
const NO_LINES: Plan["short"] = [];

/**
 * What the server would book for this now, and what is short. The last answer
 * stays while the next one is on its way.
 */
export function useShipPick({
  lines,
  byHand,
  shipmentId,
}: {
  readonly lines: readonly WantedLine[];
  readonly byHand: readonly string[];
  readonly shipmentId: string | undefined;
}) {
  const { warehouseId, building, board, today } = useDesk();
  const wanted = JSON.stringify({ lines, byHand });
  const asked = useDebouncedSearch(wanted, PAUSE_MS);
  const something = lines.length > 0 || byHand.length > 0;
  const outcome = useQuery(
    shipmentRefs.pick,
    something
      ? {
          warehouseId,
          buildingId: building.id,
          today,
          ...(shipmentId === undefined ? {} : { shipmentId }),
          ...(JSON.parse(asked) as {
            readonly lines: readonly WantedLine[];
            readonly byHand: readonly string[];
          }),
        }
      : "skip",
  );
  const live = outcome?.ok ? outcome.value : undefined;
  const { data, stale } = useKeptResult(
    live,
    outcome?.ok === false ? null : building.id,
    asked,
  );
  const answer = something ? data : undefined;
  const { pallets } = board.stock;
  const plan = useMemo(() => {
    const found = answer?.pallets ? answer : undefined;
    return {
      pallets: found
        ? found.pallets.map((pallet) => ({
            ...pallet,
            place: pallets.get(pallet.id)?.at.place.code ?? "",
          }))
        : NO_PALLETS,
      short: found?.short ?? NO_LINES,
      /** There was more stock than one look goes through. */
      cut: found?.cut === true,
      refusal: answer?.error,
    };
  }, [answer, pallets]);
  const waits = something && (stale || asked !== wanted || data === undefined);
  const denied = outcome?.ok === false ? outcome.requestId : undefined;
  return useMemo(
    () => ({ ...plan, waits: waits && denied === undefined, denied }),
    [plan, waits, denied],
  );
}
export type ShipPick = ReturnType<typeof useShipPick>;

/** The picked pallets that may leave, and why the others are left out. */
export function useByHand(
  byHand: readonly string[],
  shipmentId: string | undefined,
) {
  const { board, today } = useDesk();
  const { errorText } = useStockTexts();
  const { stock, unplaced } = board;
  return useMemo(() => {
    const leaving: PlacedPallet[] = [];
    const leftOut: { readonly id: string; readonly why: string }[] = [];
    for (const id of byHand) {
      const placed = stock.pallets.get(id);
      if (!placed) {
        const waiting = unplaced.waiting.find((pallet) => pallet.id === id);
        if (waiting)
          leftOut.push({
            id,
            why: errorText("PALLET_NOT_IN_A_SPOT", { pallet: waiting.code }),
          });
        continue;
      }
      const problem = handProblem(placed, { today, shipmentId });
      if (problem === null) leaving.push(placed);
      else
        leftOut.push({
          id,
          why: errorText(problem, { pallet: placed.pallet.code }),
        });
    }
    return { leaving, leftOut };
  }, [byHand, stock, unplaced, today, shipmentId, errorText]);
}
