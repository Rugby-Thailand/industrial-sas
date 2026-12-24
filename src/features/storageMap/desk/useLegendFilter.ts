"use client";

import { useMemo } from "react";
import { lookOf, palletMatches, placeMatches } from "../engine";
import { useDesk, useMergedLayer } from "./DeskContext";
import { useMapChoices } from "./mapChoices";

/** What the pressed entry of the legend keeps lit. Null: nothing is pressed. */
export function useLegendFilter() {
  const { board, legend, today, now } = useDesk();
  const { mode: own } = useMergedLayer();
  const { mode: liked } = useMapChoices();
  const mode = own ?? liked;
  const key = legend?.mode === mode ? legend.key : null;
  const { places } = board.stock;
  const { fullPercent, oldDays, expirySoonDays: soonDays } = board.rules;
  return useMemo(() => {
    if (key === null) return null;
    const rules = { mode, now, today, fullPercent, oldDays, soonDays };
    /** Codes of the places, and ids of the pallets that are meant. */
    const codes = new Set<string>();
    const pallets = new Set<string>();
    for (const state of places) {
      const look = lookOf(state, rules);
      if (!placeMatches(look, key)) continue;
      codes.add(state.place.code);
      for (const pallet of look.pallets)
        if (palletMatches(pallet, key)) pallets.add(pallet.id);
    }
    return { codes, pallets };
  }, [key, mode, places, now, today, fullPercent, oldDays, soonDays]);
}
