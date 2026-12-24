"use client";

import type { FunctionReference } from "convex/server";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import {
  deliveryRefs,
  moveRefs,
  palletRefs,
  placeSettingsRefs,
  shipmentRefs,
} from "@/lib/convex/stockApi";
import { OWN_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";

/** Pallets one change may touch; the server refuses more. */
const MOST_PALLETS = 60;

/** What a step has to say about a pallet afterwards. */
export interface StepPallet {
  readonly id: string;
  /** The name of its product. */
  readonly product: string;
  /** Codes of the spots. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  /** Where it goes, for the page that asks to scan the spot. */
  readonly toId?: string | undefined;
}

/**
 * The changes that need no page of their own: one press, one sentence with
 * Undo. A refusal takes the place of the sentence.
 */
export function useSteps() {
  const t = useTranslations("StockWork.said");
  const { warehouseId, building, board, open } = useDesk();
  const { eventText } = useStockTexts();
  const words = useWords();
  const pickUp = useStep(moveRefs.pickUp);
  const putBack = useStep(moveRefs.putBack);
  const cancel = useStep(moveRefs.cancel);
  const arrive = useStep(moveRefs.arrive);
  const confirm = useStep(palletRefs.confirm);
  const release = useStep(palletRefs.release);
  const hold = useStep(palletRefs.hold);
  const places = useStep(placeSettingsRefs.save);
  const fill = useStep(shipmentRefs.fill);
  const ask = useStep(deliveryRefs.askAll);
  const remove = useStockTask(palletRefs.writeOffMissing);
  const at = { warehouseId, buildingId: building.id };

  const some = (pallets: readonly StepPallet[]) =>
    pallets.slice(0, MOST_PALLETS);
  const idsOf = (pallets: readonly StepPallet[]) => pallets.map(({ id }) => id);
  /** The history says it with the same words. */
  const said = (event: string, pallets: readonly StepPallet[]) => {
    const products = new Set(pallets.map(({ product }) => product));
    const froms = new Set(pallets.map(({ from = "" }) => from));
    const tos = new Set(pallets.map(({ to = "" }) => to));
    return eventText({
      key: `pallets.${event}`,
      values: {
        pallets: pallets.length,
        products: products.size,
        product: [...products][0] ?? "",
        froms: froms.size,
        from: [...froms][0] ?? "",
        places: tos.size,
        place: [...tos][0] ?? "",
      },
    });
  };
  /** Where they stay: the spot they stand on. */
  const staying = (pallets: readonly StepPallet[]) =>
    pallets.map((pallet) => ({ ...pallet, to: pallet.from }));
  /** With labels to scan, a page asks for the one of the spot. */
  const scans = (pallets: readonly StepPallet[]) => {
    const toId = pallets[0]?.toId;
    if (!board.rules.scanLabels || toId === undefined) return false;
    open({ at: "place", id: toId });
    return true;
  };

  return {
    busy: [
      pickUp,
      putBack,
      cancel,
      arrive,
      confirm,
      release,
      hold,
      places,
      fill,
      ask,
    ].some(({ busy }) => busy),
    /** What the map knows about these pallets, for the steps below. */
    of: (ids: Iterable<string>): StepPallet[] =>
      [...ids].flatMap((id) => {
        const placed = board.stock.pallets.get(id);
        const pallet =
          placed?.pallet ??
          board.unplaced.waiting.find((waiting) => waiting.id === id) ??
          board.unplaced.missing.find((missing) => missing.id === id);
        const to = placed?.target ?? placed?.at;
        return pallet
          ? [
              {
                id,
                product: words.product(pallet.productId),
                from: placed?.at.place.code,
                to: to?.place.code,
                toId: to?.place.id,
              },
            ]
          : [];
      }),
    pickUp(pallets: readonly StepPallet[]) {
      const now = some(pallets);
      pickUp.act({ ...at, palletIds: idsOf(now) }, said("pickedUp", now));
    },
    putBack(pallets: readonly StepPallet[]) {
      const now = some(staying(pallets));
      putBack.act({ ...at, palletIds: idsOf(now) }, said("putBack", now));
    },
    cancel(pallets: readonly StepPallet[]) {
      const now = some(staying(pallets));
      cancel.act({ ...at, palletIds: idsOf(now) }, said("moveCancelled", now));
    },
    /** Moved pallets stand on their new spot. */
    arrive(pallets: readonly StepPallet[]) {
      if (scans(pallets)) return;
      const now = some(pallets);
      arrive.act({ ...at, palletIds: idsOf(now) }, said("moved", now));
    },
    /** Reserved pallets stand on their spot. */
    confirm(pallets: readonly StepPallet[]) {
      if (scans(pallets)) return;
      const now = some(pallets);
      confirm.act({ ...at, palletIds: idsOf(now) }, said("placed", now));
    },
    release(pallets: readonly StepPallet[]) {
      const now = some(pallets);
      release.act({ ...at, palletIds: idsOf(now) }, said("released", now));
    },
    endHold(pallets: readonly StepPallet[]) {
      const now = some(pallets);
      hold.act(
        { ...at, palletIds: idsOf(now), reason: "", on: false },
        said("unheld", now),
      );
    },
    reopen(place: { readonly id: string; readonly code: string }) {
      places.act(
        { ...at, locationIds: [place.id], set: { closedReason: null } },
        eventText({
          key: "pallets.opened",
          values: { places: 1, place: place.code },
        }),
      );
    },
    fill(shipment: { readonly id: string; readonly number: string }) {
      fill.act(
        { warehouseId, shipmentId: shipment.id },
        t("filled", { number: shipment.number }),
      );
    },
    askForAll(productIds: readonly string[]) {
      ask.act(
        { ...at, productIds: [...productIds] },
        t("asked", { count: productIds.length }),
      );
    },
    /** Asked first, so a refusal stays with the question. */
    remove,
    removeMissing(pallet: StepPallet, then: () => void) {
      remove.act(
        { warehouseId, palletIds: [pallet.id], reason: OWN_REASONS.missing },
        said("givenUp", [pallet]),
        then,
      );
    },
  };
}
export type Steps = ReturnType<typeof useSteps>;

function useStep<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
) {
  const { tell } = useDesk();
  const task = useStockTask(mutation);
  const { clear } = task;
  const refused = task.failure?.message;
  useEffect(() => {
    if (refused === undefined) return;
    tell({ text: refused });
    clear();
  }, [refused, tell, clear]);
  return task;
}
