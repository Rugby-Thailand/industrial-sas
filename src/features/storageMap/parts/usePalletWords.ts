"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { BadgeTone } from "@/components/ui/StatusBadge";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import type { PlacedPallet } from "../data/boardStock";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "./useWords";

const DAY_MS = 86_400_000;

export interface PalletMark {
  readonly tone: BadgeTone;
  readonly label: string;
}

/** What a list says about a pallet, the same on every page. */
export function usePalletWords() {
  const t = useTranslations("StockMap.pallet");
  const words = useWords();
  const { reasonText } = useStockTexts();
  const { board, today, now } = useDesk();
  const { rules } = board;
  return useMemo(() => {
    const age = (pallet: BoardPallet) =>
      Math.max(0, Math.floor((now - pallet.since) / DAY_MS));
    /** The one thing somebody has to know first; null when all is well. */
    const markOf = (
      pallet: BoardPallet & { readonly missingSince?: number | undefined },
      placed?: PlacedPallet,
    ): PalletMark | null => {
      if (pallet.missingSince !== undefined)
        return { tone: "danger", label: t("missing") };
      if (pallet.expires !== undefined && pallet.expires < today)
        return { tone: "danger", label: t("expired") };
      if (pallet.hold !== undefined)
        return { tone: "warning", label: t("hold") };
      if (placed?.seat.move === "moving")
        return { tone: "accent", label: t("moving") };
      if (placed?.seat.move === "planned")
        return { tone: "pending", label: t("planned") };
      if (placed?.seat.state === "reserved")
        return { tone: "pending", label: t("reserved") };
      if (pallet.shipmentId) return { tone: "accent", label: t("booked") };
      if (!placed)
        return pallet.h === null
          ? { tone: "pending", label: t("unmeasured") }
          : { tone: "pending", label: t("waiting") };
      const left =
        pallet.expires === undefined ? null : words.daysTo(pallet.expires);
      return left !== null && left <= rules.expirySoonDays
        ? { tone: "warning", label: t("expiresIn", { days: left }) }
        : null;
    };
    /** Lot, pieces and age; with the product and the spot when asked. */
    const factsOf = (
      pallet: BoardPallet,
      also: { readonly product?: boolean; readonly place?: string } = {},
    ) =>
      words.line(
        also.product && words.product(pallet.productId),
        also.place,
        words.pieces(pallet.pieces, pallet.productId),
        pallet.lot && t("lot", { lot: pallet.lot }),
        pallet.hold !== undefined &&
          t("holdWhy", { reason: reasonText(pallet.hold) }),
        t("age", { days: age(pallet) }),
      );
    return {
      age,
      markOf,
      factsOf,
      isOld: (pallet: BoardPallet) => age(pallet) >= rules.oldDays,
      open: (code: string) => t("open", { pallet: code }),
    };
  }, [t, words, reasonText, rules, today, now]);
}
