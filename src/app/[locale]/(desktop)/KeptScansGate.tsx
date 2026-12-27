"use client";

import { useConvex } from "convex/react";
import { useEffect, useSyncExternalStore } from "react";

import { useConnectionStall } from "@/components/system/connectionStall";
import { useScanOwner } from "@/components/system/keptScans";
import { scansWait, subscribeScans } from "@/lib/browser/scanOutbox";

/** Scans that a closed page left behind are not told about by anybody. */
const LOOK_MS = 5_000;

/**
 * Sends the scans that wait on this phone, on whatever page of the app
 * somebody is. The code for it is only loaded when something waits and there
 * is a signal, so an office page loads nothing for it.
 */
export function KeptScansGate() {
  const client = useConvex();
  const owner = useScanOwner();
  const signal = useConnectionStall() === null;
  const waits = useSyncExternalStore(
    subscribeScans,
    () => scansWait(owner),
    () => false,
  );
  useEffect(() => {
    if (!owner || !signal || !waits) return;
    const end = new AbortController();
    let sending = false;
    let changed = false;
    const send = async () => {
      changed = true;
      if (sending) return;
      sending = true;
      try {
        const { sendKept } = await import("@/features/pallets/kept/sendKept");
        while (changed && !end.signal.aborted) {
          changed = false;
          await sendKept(client, owner, end.signal);
        }
      } catch {
        // The scans are still there, and it is tried again.
      } finally {
        sending = false;
      }
    };
    void send();
    const unsubscribe = subscribeScans(() => void send());
    const timer = window.setInterval(() => void send(), LOOK_MS);
    return () => {
      end.abort();
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [client, owner, signal, waits]);
  return null;
}
