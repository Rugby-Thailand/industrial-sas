"use client";

import { useState } from "react";
import { valueOf } from "@/features/storageKit";
import { useMutation, useQuery } from "@/lib/convex/react";
import { printRefs, type StickerPallet } from "@/lib/convex/stockApi";
import { bayMemory, stationOf } from "./printChoice";
import { readPrintAtOnce } from "./printMemory";
import { useDeviceChoice } from "./useDeviceChoice";
import { usePrintWatch } from "./usePrintWatch";

/** The bays of a warehouse, and what this device chose of them. */
export function useBayChoice(warehouseId: string) {
  const settings = valueOf(useQuery(printRefs.settings, { warehouseId }));
  const [choice, choose] = useDeviceChoice(bayMemory, warehouseId);
  const bays = settings?.bays ?? [];
  return {
    loaded: settings !== undefined,
    bays,
    choice,
    choose,
    bay: bays.find(({ id }) => id === choice.bayId) ?? null,
    station: stationOf(bays, choice, readPrintAtOnce()),
  };
}

/**
 * The sticker of these pallets at a bay's station: where it goes from this
 * device, what became of it, and the ways on when it does not come out.
 */
export function useStationPrint(
  warehouseId: string,
  pallets: readonly StickerPallet[],
  /** Full made them a moment ago, and asked for their sticker itself. */
  fresh: boolean,
) {
  const { loaded, bays, station } = useBayChoice(warehouseId);
  const palletIds = pallets.map(({ id }) => id);
  const watched = usePrintWatch(warehouseId, palletIds[0], bays.length > 0);
  const ask = useMutation(printRefs.ask);
  const cancel = useMutation(printRefs.cancel);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Somebody sent it from this screen. */
  const [sent, setSent] = useState(false);
  const job = watched?.job ?? null;
  const at = watched?.bays.find(({ id }) => id === job?.bay);
  // A new number on it, or another sign, after it had gone to the printer.
  const stale =
    job !== null &&
    job.state !== "waiting" &&
    pallets.some(({ rev }) => rev > job.askedAt);
  const run = (write: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setFailed(false);
    write()
      .then(after, () => setFailed(true))
      .finally(() => setBusy(false));
  };
  return {
    loaded,
    /** Every bay, and whether its station is open. */
    bays: watched?.bays ?? [],
    station,
    job: job && at ? { ...job, name: at.name, open: at.open } : null,
    /** A station has it, or will: nothing more to do here. */
    covered:
      (fresh || sent) &&
      // Full asked in the same write, so the answer is only on its way.
      (watched === undefined ? fresh : job !== null && !stale),
    busy,
    failed,
    send: (bay: string) =>
      run(async () => {
        const answer = await ask({ warehouseId, bay, palletIds });
        if (!answer.ok || !answer.value.asked) throw new Error("NOT_ASKED");
        setSent(true);
      }),
    /** It is printed on this device instead. */
    here: (print: () => void) => {
      const [first] = palletIds;
      if (first) run(() => cancel({ warehouseId, palletId: first }), print);
    },
  };
}
export type StationPrint = ReturnType<typeof useStationPrint>;
