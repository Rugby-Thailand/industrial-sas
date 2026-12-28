"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef } from "react";
import { clearCode, fromThaiKeys } from "@/features/storageKit";
import { useConvex } from "@/lib/convex/react";
import { stockBoardRefs, type StockFound } from "@/lib/convex/stockApi";

/**
 * What a scanned or typed code names: a pallet or a spot. One after the other,
 * so a slow answer never overtakes a later scan. Without a signal nobody can
 * be asked, so `onBlind` gets the text as it was read.
 */
export function useStoreScan(
  warehouseId: string,
  onFound: (found: StockFound) => void,
  onUnknown: (said: string) => void,
  noSignal: boolean,
  onBlind: (text: string) => void,
) {
  const t = useTranslations("PalletsFloor.store");
  const convex = useConvex();
  const latest = useRef(0);
  /** Asked, and not answered yet. */
  const open = useRef<string>(undefined);
  // The page may have changed since: what counts is what it shows now.
  const told = useRef({ onFound, onUnknown });
  useLayoutEffect(() => {
    told.current = { onFound, onUnknown };
  });
  useEffect(() => {
    const text = open.current;
    if (!noSignal || text === undefined) return;
    // The signal went while it was asked: it is taken as it was read.
    latest.current++;
    open.current = undefined;
    onBlind(text);
  });
  return (code: string) => {
    const text = code.trim();
    if (!text) return;
    const turn = ++latest.current;
    if (noSignal) return onBlind(text);
    open.current = text;
    void (async () => {
      // A scanner types Thai letters while the keyboard is Thai.
      for (const one of new Set([text, fromThaiKeys(text)])) {
        const answer = await convex
          .query(stockBoardRefs.find, { warehouseId, code: one })
          .catch(() => null);
        if (turn !== latest.current) return;
        if (!answer?.ok || answer.value) open.current = undefined;
        if (!answer?.ok) return told.current.onUnknown(t("notAsked"));
        if (answer.value) return told.current.onFound(answer.value);
      }
      open.current = undefined;
      told.current.onUnknown(t("unknown", { code: clearCode(text) }));
    })();
  };
}
