"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useConnectionStall } from "@/components/system/connectionStall";
import { useKeptScans, useScanOwner } from "@/components/system/keptScans";
import { Button } from "@/components/ui/button";
import {
  countScansOf,
  listScans,
  sendAll,
  subscribeScans,
} from "@/lib/browser/scanOutbox";

/**
 * Signing out throws away the scans that wait on this phone, so it is asked
 * first. "Send them now" signs out by itself once the last one has arrived.
 */
export function KeptScansQuestion({
  userId,
  onSignOut,
  onStay,
}: {
  readonly userId: string | undefined;
  readonly onSignOut: () => void;
  readonly onStay: () => void;
}) {
  const t = useTranslations("App");
  const owner = useScanOwner();
  const noSignal = useConnectionStall() !== null;
  const count = useSyncExternalStore(
    subscribeScans,
    () => countScansOf(userId),
    () => 0,
  );
  const stopped = useKeptScans().some((scan) => scan.stopped);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const mine = useSyncExternalStore(
    subscribeScans,
    () => listScans(owner).length,
    () => 0,
  );
  const done = useRef(false);
  useEffect(() => {
    if (count > 0 || done.current) return;
    done.current = true;
    // They may also have gone out by themselves: then nothing is asked.
    if (sending) onSignOut();
    else onStay();
  }, [count, sending, onSignOut, onStay]);
  // Nothing more goes out from here: one needs an answer on its page, or the
  // rest was scanned in another organization.
  if (sending && count > 0 && (stopped || mine === 0)) setSending(false);
  return (
    <section className="grid gap-2">
      <h3
        ref={heading}
        tabIndex={-1}
        className="font-semibold text-text outline-none"
      >
        {t("signOutKept", { count })}
      </h3>
      <p role="status" className="text-sm text-muted">
        {t(
          noSignal
            ? "signOutNoSignal"
            : stopped
              ? "signOutAsks"
              : "signOutKeptHint",
        )}
      </p>
      <Button
        type="button"
        pending={sending && !noSignal}
        pendingLabel={t("signOutSending")}
        disabled={noSignal || owner === null}
        onClick={() => {
          if (owner) sendAll(owner);
          setSending(true);
        }}
      >
        {t("signOutSend")}
      </Button>
      <Button type="button" variant="outline" onClick={onStay}>
        {t("signOutStay")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        disabled={noSignal}
        onClick={onSignOut}
      >
        {t("signOutThrow")}
      </Button>
    </section>
  );
}
