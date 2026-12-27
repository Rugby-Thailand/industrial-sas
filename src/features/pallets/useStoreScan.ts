"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { clearCode, fromThaiKeys } from "@/features/storageKit";
import { useConvex } from "@/lib/convex/react";
import { stockBoardRefs, type StockFound } from "@/lib/convex/stockApi";

/**
 * What a scanned or typed code names: a pallet or a spot. One after the other,
 * so a slow answer never overtakes a later scan.
 */
export function useStoreScan(
  warehouseId: string,
  onFound: (found: StockFound) => void,
  onUnknown: (said: string) => void,
) {
  const t = useTranslations("PalletsFloor.store");
  const convex = useConvex();
  const latest = useRef(0);
  return (code: string) => {
    const text = code.trim();
    if (!text) return;
    const turn = ++latest.current;
    void (async () => {
      // A scanner types Thai letters while the keyboard is Thai.
      for (const one of new Set([text, fromThaiKeys(text)])) {
        const answer = await convex
          .query(stockBoardRefs.find, { warehouseId, code: one })
          .catch(() => null);
        if (turn !== latest.current) return;
        if (!answer?.ok) return onUnknown(t("notAsked"));
        if (answer.value) return onFound(answer.value);
      }
      onUnknown(t("unknown", { code: clearCode(text) }));
    })();
  };
}
