"use client";

import { useCallback, useMemo, useState } from "react";
import { flushSync } from "react-dom";

import { useQuery_experimental } from "@/lib/convex/react";
import { hasFailed, lineRefs, valueOf } from "../lineApi";
import { NOTHING, withNewest, withOlder } from "./messageRows";

/**
 * The messages of one chat; mount it again for another one. However far
 * somebody reads back, two pages are subscribed to.
 */
export function useMessages(chatId: string) {
  const [known, setKnown] = useState(NOTHING);
  const [cursor, setCursor] = useState<string | null>(null);
  const newest = useQuery_experimental({
    query: lineRefs.messages,
    args: { chatId },
  });
  const older = useQuery_experimental({
    query: lineRefs.messages,
    args: cursor === null ? "skip" : { chatId, cursor },
  });
  const newestPage = valueOf(newest);
  const olderPage = valueOf(older);
  let now = known;
  if (newestPage && now.newest !== newestPage)
    now = withNewest(now, newestPage);
  if (cursor !== null && olderPage && now.older?.answer !== olderPage)
    now = withOlder(now, cursor, olderPage);
  if (now !== known) setKnown(now);
  // So much came at once that it is no longer before what is shown.
  if (cursor !== null && cursor !== now.next && now.older?.cursor !== cursor)
    setCursor(null);

  const { rows, next } = now;
  const loadOlder = useCallback(() => {
    if (next !== null) setCursor(next);
  }, [next]);
  const asked = cursor !== null && cursor === now.next;
  const loading = asked && older.status === "pending";
  const olderFailed = asked && hasFailed(older);
  const askOlder = useCallback(() => {
    // Convex asks again only after everybody let go of the answer.
    if (olderFailed) flushSync(() => setCursor(null));
    loadOlder();
  }, [olderFailed, loadOlder]);
  const ready = now.newest !== null;
  const failed = !ready && hasFailed(newest);
  // The same object until something of it changes: see `Messages`.
  return useMemo(
    () => ({
      rows,
      ready,
      failed,
      /** There is more before these. */
      more: next !== null,
      loading,
      olderFailed,
      /** When somebody comes near the top; what failed is left alone. */
      loadOlder,
      /** A tap on the line that says so. What failed is asked once more. */
      askOlder,
    }),
    [rows, ready, failed, next, loading, olderFailed, loadOlder, askOlder],
  );
}
