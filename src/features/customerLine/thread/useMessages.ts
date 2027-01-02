"use client";

import { useCallback, useState } from "react";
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

  const { next } = now;
  const loadOlder = useCallback(() => {
    if (next !== null) setCursor(next);
  }, [next]);
  const asked = cursor !== null && cursor === now.next;
  const loading = asked && older.status === "pending";
  return {
    rows: now.rows,
    ready: now.newest !== null,
    failed: now.newest === null && hasFailed(newest),
    /** There is more before these. */
    more: now.next !== null,
    loading,
    olderFailed: asked && hasFailed(older),
    /** When somebody comes near the top; what failed is left alone. */
    loadOlder,
    /** A tap on the line that says so. What failed is asked once more. */
    askOlder: () => {
      // Convex asks again only after everybody let go of the answer.
      if (asked && hasFailed(older)) flushSync(() => setCursor(null));
      loadOlder();
    },
  };
}
