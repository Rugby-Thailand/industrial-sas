"use client";

import { useEffect, useRef, useState } from "react";

import { sessionPreferences } from "@/lib/browser/storage";
import type { LeaveType } from "../../../convex/model/hr/policy";
import type { LeavePrefill } from "./assistantRoutes";

export type LeaveDraft = {
  readonly type: LeaveType;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly evidence: string;
  readonly eventDate: string;
};

const STORAGE_KEY = "hr:leave-draft";
const TTL = 30 * 60 * 1000;

function readDraft(identity?: string): LeavePrefill | undefined {
  if (!identity) return undefined;
  return sessionPreferences.read<LeavePrefill | undefined>(
    STORAGE_KEY,
    (stored) => {
      if (!stored || typeof stored !== "object") return undefined;
      const draft = stored as {
        identity?: unknown;
        expiresAt?: unknown;
        type?: unknown;
        from?: unknown;
        to?: unknown;
      };
      if (
        draft.identity !== identity ||
        typeof draft.expiresAt !== "number" ||
        draft.expiresAt <= Date.now()
      )
        return undefined;
      if (
        typeof draft.type !== "string" ||
        typeof draft.from !== "string" ||
        typeof draft.to !== "string"
      )
        return undefined;
      return { type: draft.type as LeaveType, from: draft.from, to: draft.to };
    },
    undefined,
  );
}

export function clearLeaveDraftExcept(identity?: string) {
  if (!readDraft(identity)) sessionPreferences.remove(STORAGE_KEY);
}

/** Only type and ordinary leave dates survive reload. Reasons, evidence, and
 * event dates live only in the current form. Recovery of pending writes is
 * owned separately by useHrWrite. */
export function useLeaveDraft(
  initial: LeaveDraft,
  identity: string | undefined,
  recovery: "wait" | "resume" | "committed",
) {
  const original = useRef(initial);
  const [draft, setDraft] = useState(initial);
  const [restored, setRestored] = useState(!identity);

  useEffect(() => {
    if (!identity || recovery === "wait") return;
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      if (recovery === "committed") {
        if (readDraft(identity)) sessionPreferences.remove(STORAGE_KEY);
        setDraft(original.current);
        setRestored(true);
        return;
      }
      if (restored) return;
      const saved = readDraft(identity);
      setDraft((current) =>
        current === original.current && saved
          ? { ...current, ...saved }
          : current,
      );
      setRestored(true);
    });
    return () => {
      disposed = true;
    };
    // The form is keyed by actor and operation. Read exactly once on mount.
  }, [identity, recovery, restored]);

  function save(values: LeaveDraft) {
    setDraft(values);
    if (!identity) return;
    if (values.type === initial.type && !values.from && !values.to) {
      sessionPreferences.remove(STORAGE_KEY);
      return;
    }
    sessionPreferences.write(STORAGE_KEY, {
      identity,
      expiresAt: Date.now() + TTL,
      type: values.type,
      from: values.from,
      to: values.to,
    });
  }

  return { draft, save, restored };
}
