"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { JobKind, useJobs } from "./jobs";
import type { PalletGroup } from "./waiting";

/** The spots and pallets one kind of work is about, lit on the map. */
export function useKindLit(
  kind: JobKind | null,
  { work, waiting, missing }: ReturnType<typeof useJobs>,
) {
  const t = useTranslations("StockWork.todo");
  const { board } = useDesk();
  const { pallets, byId } = board.stock;
  const { moves, problems, low } = waiting;
  const lit = useMemo(() => {
    const ids = new Set<string>();
    const places = new Set<string>();
    const place = (id: string | null | undefined) => {
      const code = id ? byId.get(id)?.place.code : undefined;
      if (code !== undefined) places.add(code);
    };
    const pallet = (id: string) => {
      const placed = pallets.get(id);
      if (!placed) return;
      ids.add(id);
      places.add(placed.at.place.code);
    };
    const groups = (...lists: readonly (readonly PalletGroup[])[]) => {
      for (const group of lists.flat())
        for (const { id } of group.pallets) pallet(id);
    };
    switch (kind) {
      case "ship":
        for (const [id, placed] of pallets)
          if (placed.pallet.shipmentId !== undefined) pallet(id);
        break;
      case "put":
        groups(work.reserved);
        break;
      case "move":
        for (const { from, to } of moves.items) {
          place(from?.id);
          place(to?.id);
        }
        break;
      case "count":
        for (const { placeId } of work.due) place(placeId);
        break;
      case "problems":
        groups(work.onHold);
        for (const one of problems.items) {
          place(one.place?.id);
          if (one.pallet) pallet(one.pallet.id);
        }
        for (const { lastPlaceId } of missing) place(lastPlaceId);
        break;
      case "order": {
        const wanted = new Set<string>(
          low.items.map(({ product }) => product.productId),
        );
        for (const [id, placed] of pallets)
          if (wanted.has(placed.pallet.productId)) pallet(id);
        break;
      }
      case "dates":
        groups(work.expired, work.expiring, work.old);
        break;
      default:
    }
    // As text: a list that came again without a change must not draw again.
    return places.size ? JSON.stringify([[...places], [...ids]]) : null;
  }, [
    kind,
    pallets,
    byId,
    work,
    moves.items,
    problems.items,
    low.items,
    missing,
  ]);
  useMapLayer(
    useMemo(() => {
      if (!lit || !kind) return null;
      const [places, ids] = JSON.parse(lit) as [string[], string[]];
      return {
        filter: {
          places: new Set(places),
          ...(ids.length ? { pallets: new Set(ids) } : {}),
        },
        legend: t("lit", { kind: t(`kinds.${kind}`) }),
      };
    }, [lit, kind, t]),
  );
}
