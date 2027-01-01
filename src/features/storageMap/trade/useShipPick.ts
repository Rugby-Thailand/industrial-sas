"use client";

import { useMemo } from "react";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { shipmentRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "@/features/storageKit";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { WantedLine } from "../../../../convex/model/stock/shipping";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk } from "../desk/DeskContext";
import { handProblem } from "./shipDraft";

type Answer = RefValue<typeof shipmentRefs.pick>;
type Plan = Extract<Answer, { readonly pallets: unknown }>;
type PickedPallet = Plan["pallets"][number] & {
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
  toBuilding,
  customerId,
}: {
  readonly lines: readonly WantedLine[];
  readonly byHand: readonly string[];
  readonly shipmentId: string | undefined;
  /** To one of our own: a pallet of a job then only goes whole. */
  readonly toBuilding: boolean;
  /** Boxes that were made for another customer's order stay. */
  readonly customerId: Id<"customers"> | undefined;
}) {
  const { warehouseId, building, board, today } = useDesk();
  const wanted = JSON.stringify({ lines, byHand, toBuilding, customerId });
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
            readonly toBuilding: boolean;
            readonly customerId?: Id<"customers">;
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
  const { pallets, loading } = board.stock;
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
  // The stock comes in parts: a pallet may be booked before its spot is here.
  const placeless = loading && plan.pallets.some(({ place }) => place === "");
  const waits =
    something && (stale || asked !== wanted || data === undefined || placeless);
  const denied = outcome?.ok === false ? outcome.requestId : undefined;
  return useMemo(
    () => ({ ...plan, waits: waits && denied === undefined, denied }),
    [plan, waits, denied],
  );
}

/**
 * The picked pallets that may leave, and why the others are left out. The
 * stock comes in parts, so a pallet that is not here yet is no reason: it
 * stays in what is asked for, and the server knows whether it may leave.
 */
export function useByHand(
  byHand: readonly string[],
  shipmentId: string | undefined,
) {
  const { board, today } = useDesk();
  const { errorText } = useStockTexts();
  const { stock, unplaced, unplacedLoading = false } = board;
  const loading = stock.loading || unplacedLoading;
  return useMemo(() => {
    const leaving: PlacedPallet[] = [];
    const asked: string[] = [];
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
        else if (loading) asked.push(id);
        else leftOut.push({ id, why: errorText("PALLET_NOT_FOUND") });
        continue;
      }
      const problem = handProblem(placed, { today, shipmentId });
      if (problem === null) {
        leaving.push(placed);
        asked.push(id);
      } else
        leftOut.push({
          id,
          why: errorText(problem, { pallet: placed.pallet.code }),
        });
    }
    return {
      leaving,
      leftOut,
      /** What to ask the server for: those that may leave or are to come. */
      asked,
      /** How many are not here yet. */
      coming: asked.length - leaving.length,
    };
  }, [byHand, stock, unplaced, loading, today, shipmentId, errorText]);
}
