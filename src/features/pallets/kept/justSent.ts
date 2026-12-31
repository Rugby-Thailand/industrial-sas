"use client";

import { useSyncExternalStore } from "react";
import { mayMove } from "@/lib/browser/motion";
import type { KeptScan } from "@/lib/browser/scanOutbox";

/** A line needs so long to leave; until then it is still drawn. */
export const LEAVES_MS = 300;
/** Long enough to be read by somebody who carries on. */
const TOLD_MS = 5000;

interface Sent {
  readonly scan: KeptScan;
  readonly leaves: boolean;
}

/**
 * What this tab sent a moment ago, the oldest first. The pages change what
 * they show as soon as a scan is sent, so none of them can keep this itself.
 */
let sent: readonly Sent[] = [];
const listeners = new Set<() => void>();
const change = (next: readonly Sent[]) => {
  sent = next;
  listeners.forEach((listener) => listener());
};

export function tellSent(scan: KeptScan) {
  const is = (one: Sent) => one.scan.id === scan.id;
  change([...sent.filter((one) => !is(one)), { scan, leaves: mayMove() }]);
  setTimeout(
    () =>
      change(sent.map((one) => (is(one) ? { ...one, leaves: false } : one))),
    LEAVES_MS,
  );
  setTimeout(() => change(sent.filter((one) => !is(one))), TOLD_MS);
}

/** One was thrown away, so nobody says that all of them were sent. */
export const forgetSent = () => {
  if (sent.length) change([]);
};

const NONE: readonly Sent[] = [];
export const useJustSent = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => sent,
    () => NONE,
  );
