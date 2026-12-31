"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useScanOwner, useKeptScans } from "@/components/system/keptScans";
import { useConnectionStall } from "@/components/system/connectionStall";
import { KEPT, type StockJournal } from "@/features/storageKit";
import {
  addScan,
  askToStay,
  changeScan,
  newTruck,
  othersWait,
  removeScan,
  subscribeScans,
  truckOf,
  type KeptScan,
  type NewScan,
  type ScanContent,
} from "@/lib/browser/scanOutbox";
import { forgetSent } from "./justSent";
import { nameOf, numbers, pending, refusals } from "./memory";

/** A page waits no longer than this for an answer, also with a connection. */
const LATE_MS = 10_000;

type Kind = KeptScan["kind"];
type Content = ScanContent & {
  readonly warehouseId: string;
  readonly pieces?: number | undefined;
  readonly counted?: number | undefined;
};

/** What is written down of a change, and the quantities that are not. */
function entryOf(kind: Kind, all: Content) {
  const { warehouseId, pieces, counted, ...content } = all;
  const amounts = Object.fromEntries(
    Object.entries({ pieces, counted }).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value] as const],
    ),
  );
  const some = Object.keys(amounts).length > 0;
  const pallet = content.palletIds
    ?.flatMap((id) => nameOf(id) ?? [])
    .join(", ");
  const spot = nameOf(content.locationId);
  return {
    amounts: some ? amounts : undefined,
    entry: {
      kind,
      warehouseId,
      content: {
        ...content,
        // The first pallet opens the truck, which has no ID yet.
        ...(kind === "put" && content.shipmentId === undefined
          ? { shipmentId: newTruck() }
          : {}),
      },
      ...(pallet ? { pallet } : {}),
      ...(spot ? { spot } : {}),
      ...(some ? { number: true as const } : {}),
    },
  };
}

/**
 * The scans of a page that outlive the signal. `on` says that a new one has
 * to be kept, and not sent: there is no signal, or older ones go first.
 */
export function useOutbox(warehouseId: string) {
  const owner = useScanOwner();
  const stall = useConnectionStall();
  const all = useKeptScans();
  const scans = useMemo(
    () => all.filter((scan) => scan.warehouseId === warehouseId),
    [all, warehouseId],
  );
  const others = useSyncExternalStore(
    subscribeScans,
    () => owner !== null && othersWait(owner.userId),
    () => false,
  );
  const noSignal = stall !== null;
  // Whoever waits for an answer is told as soon as the signal is gone.
  const waiting = useRef(new Set<() => void>());
  const gone = useRef(noSignal);
  useEffect(() => {
    gone.current = noSignal;
    if (noSignal) for (const keep of waiting.current) keep();
  }, [noSignal]);

  /** For `useStockCommand`: written down, then sent, and kept without an answer. */
  const journal =
    <C extends Content>(kind: Kind): StockJournal<C> =>
    (content, requestId) => {
      if (!owner) return undefined;
      const { entry, amounts } = entryOf(kind, content);
      const scan = addScan(owner, {
        ...entry,
        requestId,
        kept: false,
        tried: true,
      });
      if (!scan) return undefined;
      return async (answer) => {
        let keep = () => {};
        const late = new Promise<typeof KEPT>((resolve) => {
          keep = () => resolve(KEPT);
        });
        const timer = setTimeout(keep, LATE_MS);
        waiting.current.add(keep);
        if (gone.current) keep();
        try {
          const first = await Promise.race([answer, late]);
          if (first !== KEPT) {
            removeScan(owner, scan);
            return first;
          }
        } catch (error) {
          // The page says so, and sends the same again when somebody asks.
          removeScan(owner, scan);
          throw error;
        } finally {
          clearTimeout(timer);
          waiting.current.delete(keep);
        }
        // Its answer still comes. Until then nobody sends it a second time.
        answer.catch(() => {});
        pending.set(requestId, answer);
        if (amounts) numbers.set(scan.id, amounts);
        changeScan(owner, scan, { kept: true });
        askToStay();
        return KEPT;
      };
    };

  return {
    /** Which truck a new one became, once the server has said it. */
    truckOf: (name: string | undefined) =>
      owner && name !== undefined
        ? truckOf(owner, warehouseId, name)
        : undefined,
    /** Whether this phone keeps anything at all: somebody is signed in. */
    keeps: owner !== null,
    noSignal,
    on: owner !== null && (noSignal || scans.length > 0),
    /** Of this warehouse, first the next one. */
    scans,
    /** Of every warehouse: one of them may not be this person's any more. */
    all,
    /** Whether somebody else's scans wait on this phone. */
    others,
    journal,
    /** False when the phone could not write it down: it is not kept. */
    keep(
      kind: Kind,
      content: Content,
      read: Pick<NewScan, "pallet" | "spot"> = {},
    ) {
      if (!owner) return false;
      const { entry, amounts } = entryOf(kind, content);
      const scan = addScan(owner, {
        ...entry,
        ...read,
        requestId: crypto.randomUUID(),
        kept: true,
        tried: false,
      });
      if (!scan) return false;
      if (amounts) numbers.set(scan.id, amounts);
      askToStay();
      return true;
    },
    /** Done in another way: a new request in the place of the old one. */
    instead(
      scan: KeptScan,
      change: Partial<Pick<KeptScan, "kind" | "pallet" | "spot" | "number">> & {
        readonly content: ScanContent;
      },
      amounts: Readonly<Record<string, number>> | undefined,
    ) {
      if (!owner) return false;
      const { id } = scan;
      const write = (some: typeof amounts) => {
        if (some) numbers.set(id, some);
        else numbers.delete(id);
      };
      // Before it can be sent, and as it was when it could not be changed.
      const before = numbers.get(id);
      write(amounts);
      const done = changeScan(owner, scan, {
        ...change,
        requestId: crypto.randomUUID(),
        number: amounts ? true : change.number,
        stopped: undefined,
        tried: false,
      });
      if (!done) write(before);
      return done !== null;
    },
    /** The same again, also when it is older than a day. */
    again(scan: KeptScan) {
      if (!owner) return;
      refusals.delete(scan.requestId);
      changeScan(owner, scan, { stopped: undefined, sendOld: true });
    },
    drop(scan: KeptScan) {
      if (!owner) return;
      numbers.delete(scan.id);
      pending.delete(scan.requestId);
      forgetSent();
      removeScan(owner, scan);
    },
  };
}
export type Outbox = ReturnType<typeof useOutbox>;
