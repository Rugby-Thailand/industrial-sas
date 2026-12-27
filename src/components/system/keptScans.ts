"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import {
  isOldScan,
  keptScans,
  subscribeScans,
  type KeptScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";

/**
 * Whose scans this phone keeps now. The shell knows the person and the
 * organization; outside it there is nobody, and nothing is kept.
 */
export const ScanOwnerContext = createContext<ScanOwner | null>(null);
export const useScanOwner = () => useContext(ScanOwnerContext);

const NONE: readonly KeptScan[] = [];

/** The scans of this person that wait for the server, first the next one. */
export function useKeptScans(): readonly KeptScan[] {
  const owner = useScanOwner();
  return useSyncExternalStore(
    subscribeScans,
    () => keptScans(owner),
    () => NONE,
  );
}

const listeners = new Set<() => void>();
let missing = false;
/**
 * The code that sends them cannot be loaded, although there is a signal: a new
 * version of the app is online. Only loading the page again helps.
 */
export function setSenderMissing(is: boolean) {
  if (missing === is) return;
  missing = is;
  listeners.forEach((listener) => listener());
}
export const useSenderMissing = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => missing,
    () => false,
  );

const MINUTE_MS = 60_000;

/** Whether a scan is too old to go by itself, also when it turns old here. */
export function useIsOldScan() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (scan: KeptScan) => isOldScan(scan, now);
}
