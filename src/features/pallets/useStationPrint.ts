"use client";

import { useEffect, useState } from "react";
import { valueOf } from "@/features/storageKit";
import { useMutation, useQuery } from "@/lib/convex/react";
import { printRefs, type StickerPallet } from "@/lib/convex/stockApi";
import { CLAIM_MS, UNTAKEN_MS } from "../../../convex/model/stock/prints";
import { bayMemory, stationOf } from "./printChoice";
import { readPrintAtOnce } from "./printMemory";
import { useDeviceChoice } from "./useDeviceChoice";
import { usePrintWatch } from "./usePrintWatch";

/** The bays of a warehouse, and what this device chose of them. */
export function useBayChoice(warehouseId: string) {
  const answer = useQuery(printRefs.settings, { warehouseId });
  const settings = valueOf(answer);
  const [choice, choose] = useDeviceChoice(bayMemory, warehouseId);
  const bays = settings?.bays ?? [];
  return {
    /** Answered. A refusal is an answer: no bays, this device prints. */
    loaded: answer !== undefined,
    denied: answer && !answer.ok ? answer.requestId : null,
    bays,
    choice,
    choose,
    bay: bays.find(({ id }) => id === choice.bayId) ?? null,
    station: stationOf(bays, choice, readPrintAtOnce()),
  };
}

/**
 * Whether a sticker has waited too long for its station, by this device's own
 * clock from when it first saw it so. One that a page took and never finished
 * counts too, once the server would give it to another.
 */
function useUntaken(job: { id: string; state: string } | null) {
  const state = job && job.state !== "sent" ? job.state : null;
  const key = state && `${job!.id}:${state}`;
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(
      () => setLate(key),
      state === "waiting" ? UNTAKEN_MS : CLAIM_MS,
    );
    return () => clearTimeout(timer);
  }, [key, state]);
  return key !== null && late === key;
}

/** How long taking it back may take before the screen stops being sure. */
const SURE_MS = 3000;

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
  const stuck = useUntaken(job);
  /** Printed here, and a station may print it too. */
  const [twice, setTwice] = useState(false);
  // A new number on it, or another sign, after it had gone to the printer.
  const stale =
    job !== null &&
    job.state !== "waiting" &&
    pallets.some(({ rev }) => rev > job.askedAt);
  const run = (write: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    write()
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return {
    loaded,
    /** Every bay: nobody knows beforehand which station is open. */
    bays: watched?.bays ?? [],
    station,
    job: job && at ? { ...job, name: at.name } : null,
    stuck,
    twice,
    /** A station has it, or will: nothing more to do here. */
    covered:
      (fresh || sent) &&
      // Full asked in the same write, so the answer is only on its way.
      (watched === undefined ? fresh : job !== null && !stale),
    busy,
    failed,
    send: (bay: string) => {
      setTwice(false);
      run(async () => {
        const answer = await ask({ warehouseId, bay, palletIds });
        if (!answer.ok || !answer.value.asked) throw new Error("NOT_ASKED");
        setSent(true);
      });
    },
    /**
     * It is printed on this device instead, at once: the internet may be why
     * the station does not. It is taken back beside that.
     */
    here: (print: () => void) => {
      const [first] = palletIds;
      print();
      if (!first) return;
      setTwice(false);
      const unsure = setTimeout(() => setTwice(true), SURE_MS);
      cancel({ warehouseId, palletId: first })
        .then(
          (answer) => setTwice(!answer.ok || answer.value.twice),
          () => setTwice(true),
        )
        .finally(() => clearTimeout(unsure));
    },
  };
}
export type StationPrint = ReturnType<typeof useStationPrint>;
