"use client";

import { useState } from "react";

export interface KeptResult<Value> {
  /** The live result, or while the next request loads, the last one. */
  readonly data: Value | undefined;
  /** True while `data` is the last request's result and the next one loads. */
  readonly stale: boolean;
}

/**
 * Keeps a list's last result on screen while a new request loads (a search,
 * filter chip, sort or page), so the list dims instead of flashing to a
 * skeleton.
 *
 * - `live` is the query's ready value: `undefined` while it loads or skips.
 * - `scope` is the list's identity. A result is never carried into another
 *   scope, such as another warehouse, tab or person. Pass null after a
 *   refusal or loss of access to discard the last answer immediately.
 * - `request` names what the person asked for, including text still being
 *   typed. Only a different request shows the last result; the same request
 *   loading again (a reconnect, an access check) shows the loading state as
 *   before.
 *
 * A new result object is compared by value before it replaces the kept one,
 * so a copy made during render does not loop. Render a stale result inert,
 * as `UpdatingRegion` does: it may not match the new criteria, so nobody may
 * act on its rows, and take paging cursors from the live result only.
 */
export function useKeptResult<Value>(
  live: Value | undefined,
  scope: string | null,
  request: string,
): KeptResult<Value> {
  const [kept, setKept] = useState<{
    readonly scope: string;
    readonly request: string;
    readonly value: Value;
  }>();
  if (scope === null) {
    if (kept !== undefined) setKept(undefined);
    return { data: undefined, stale: false };
  }
  if (live === undefined && kept !== undefined && kept.scope !== scope)
    setKept(undefined);
  if (
    live !== undefined &&
    (kept?.scope !== scope ||
      kept.request !== request ||
      (kept.value !== live &&
        // An equal answer in a new object must not re-render forever.
        JSON.stringify(kept.value) !== JSON.stringify(live)))
  )
    setKept({ scope, request, value: live });
  if (live !== undefined) return { data: live, stale: false };
  if (kept?.scope === scope && kept.request !== request)
    return { data: kept.value, stale: true };
  return { data: undefined, stale: false };
}
