"use client";

import type { FunctionReference } from "convex/server";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import {
  deliveryRefs,
  moveRefs,
  palletRefs,
  placeSettingsRefs,
} from "@/lib/convex/stockApi";
import { useStockTexts } from "@/features/storageKit";
import { CANCELLED_BLOCK } from "../../../../convex/model/stock/reasons";
import { type DeskMessage, useDesk } from "../desk/DeskContext";
import { MOST_AT_ONCE } from "../parts/inParts";
import { useGo } from "../parts/useGo";
import { useCountFirst } from "../parts/useCountFirst";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";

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
  /** Why it is on hold. */
  readonly hold?: string | undefined;
}

/**
 * The changes that need no page of their own: one press, one sentence with
 * Undo. A refusal takes the place of the sentence.
 */
export function useSteps() {
  const t = useTranslations("StockWork.said");
  const { warehouseId, building, board } = useDesk();
  const go = useGo();
  const { eventText } = useStockTexts();
  const words = useWords();
  const pickUp = useStep(moveRefs.pickUp);
  const putBack = useStep(moveRefs.putBack);
  const cancel = useStep(moveRefs.cancel);
  const arrive = useStep(moveRefs.arrive);
  const count = useCountFirst();
  const counting = useTranslations("StockPlacing.countFirst");
  const confirm = useStep(palletRefs.confirm, (code) => {
    const found = [...board.stock.pallets.values()].find(
      ({ pallet }) => pallet.code === code,
    );
    return (
      found && {
        label: counting("count", { pallet: found.pallet.code }),
        run: () => count.open(found.pallet.id, found.at.place.id),
      }
    );
  });
  const release = useStep(palletRefs.release);
  const hold = useStep(palletRefs.hold);
  const places = useStep(placeSettingsRefs.save);
  const ask = useStep(deliveryRefs.askAll);
  const at = { warehouseId, buildingId: building.id };

  const some = (pallets: readonly StepPallet[]) =>
    pallets.slice(0, MOST_AT_ONCE);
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
    if (board.rules.flow.label !== "must" || toId === undefined) return false;
    // Only these: others may be on their way to the same spot.
    go.withPallets({ at: "place", id: toId }, idsOf(pallets));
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
                hold: pallet.hold,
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
      const go = () => {
        if (scans(pallets)) return;
        const now = some(pallets);
        confirm.act({ ...at, palletIds: idsOf(now) }, said("placed", now));
      };
      const [one, ...others] = pallets;
      if (!count.must || !one || others.length) return go();
      void count.needed(one.id).then((needed) => {
        if (needed) count.open(one.id, one.toId);
        else go();
      });
    },
    release(pallets: readonly StepPallet[]) {
      const now = some(pallets);
      release.act({ ...at, palletIds: idsOf(now) }, said("released", now));
    },
    endHold(pallets: readonly StepPallet[]) {
      if (pallets.some(({ hold }) => hold === CANCELLED_BLOCK)) {
        // Whoever lets a cancelled block go says why, on a page of its own.
        go.withPallets({ at: "hold", tab: "release" }, idsOf(pallets));
        return;
      }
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
    askForAll(productIds: readonly string[]) {
      const now = productIds.slice(0, MOST_AT_ONCE);
      ask.act({ ...at, productIds: now }, t("asked", { count: now.length }));
    },
  };
}
export type Steps = ReturnType<typeof useSteps>;

function useStep<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  /** A way on from a refusal that names a pallet to count. */
  countFirst?: (pallet: string) => DeskMessage["action"],
) {
  const { tell } = useDesk();
  const task = useStockTask(mutation);
  const { clear } = task;
  const refused = task.failure?.message;
  const uncounted =
    task.failure?.code === "COUNT_FIRST"
      ? String(task.failure.values?.pallet)
      : undefined;
  const way = useRef(countFirst);
  useEffect(() => {
    way.current = countFirst;
  });
  useEffect(() => {
    if (refused === undefined) return;
    const action = uncounted ? way.current?.(uncounted) : undefined;
    tell({ text: refused, ...(action ? { action } : {}) });
    clear();
  }, [refused, uncounted, tell, clear]);
  return task;
}
