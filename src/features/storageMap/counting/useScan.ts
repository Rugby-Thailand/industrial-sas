"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useConvex } from "@/lib/convex/react";
import { stockBoardRefs, type StockFound } from "@/lib/convex/stockApi";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { isLabel } from "../desk/search";
import { fromThaiKeys } from "../desk/thaiKeys";
import type { ScanAnswer } from "../parts/ScanField";
import { scanned, type Seen } from "./marks";

/**
 * Reads labels in front of a spot. `add` notes a pallet and says what it is;
 * `onPlace` gets the label of a spot. A pallet the open building does not
 * know is looked up on the server, and `late` says what came of it.
 */
export function useScan(
  here: PlaceState,
  {
    add,
    onPlace,
  }: {
    readonly add: (pallet: Seen) => string;
    readonly onPlace: (state: PlaceState) => ScanAnswer;
  },
) {
  const t = useTranslations("StockCounting.scan");
  const convex = useConvex();
  const { errorText } = useStockTexts();
  const { board, buildings, warehouseId } = useDesk();
  const [late, setLate] = useState<ScanAnswer | null>(null);
  /** The last code that was looked up, while the page is open. */
  const asked = useRef<string>(undefined);
  const latest = useRef(add);
  useEffect(() => {
    latest.current = add;
  });
  useEffect(() => () => void (asked.current = undefined), []);

  const read = (found: StockFound | null, code: string): ScanAnswer => {
    if (found?.kind !== "pallet")
      return {
        text: t(found ? "placeElsewhere" : "unknown", { code }),
        refused: true,
      };
    const { id, code: pallet, left, transferId, buildingId } = found;
    if (left !== undefined && left !== "MISSING")
      return { text: errorText("PALLET_GONE", { pallet }), refused: true };
    if (transferId)
      return {
        text: errorText("PALLET_ON_THE_WAY", { pallet }),
        refused: true,
      };
    const building = buildings.find((one) => one.id === buildingId)?.name;
    return {
      text: latest.current({
        id,
        code: pallet,
        ...(building ? { building } : {}),
      }),
    };
  };
  async function lookUp(text: string, say?: (answer: ScanAnswer) => void) {
    asked.current = text;
    let answer: ScanAnswer | undefined;
    // As it was typed, then as an English keyboard would have written it.
    for (const code of new Set([text, fromThaiKeys(text)]))
      try {
        const outcome = await convex.query(stockBoardRefs.find, {
          warehouseId,
          code,
        });
        if (asked.current !== text) return;
        const found = outcome.ok ? outcome.value : null;
        answer = read(found, code);
        if (found) break;
      } catch {
        answer = { text: t("offline", { code }), refused: true };
        break;
      }
    if (asked.current !== text || !answer) return;
    setLate(answer);
    say?.(answer);
  }

  /** `say` gets an answer that takes a moment, for who does not look here. */
  function scan(
    text: string,
    say?: (answer: ScanAnswer) => void,
  ): ScanAnswer | void {
    setLate(null);
    asked.current = undefined;
    const result = scanned(board, here, text);
    switch (result.kind) {
      case "place":
        return onPlace(result.state);
      case "pallet":
        return { text: add(result.pallet) };
      case "refused":
        return {
          text: errorText(result.refused.code, result.refused.values),
          refused: true,
        };
      case "unknown":
        setLate({ text: t("looking", { code: text.trim() }) });
        void lookUp(text.trim(), say);
    }
  }
  return {
    scan,
    /** True for a label, and for what the open building knows. */
    knows: (text: string) =>
      isLabel(text) || scanned(board, here, text).kind !== "unknown",
    late,
  };
}
