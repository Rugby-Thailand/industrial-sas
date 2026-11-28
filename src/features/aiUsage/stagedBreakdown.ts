import { useConvex } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { addMetrics } from "../../../convex/model/aiUsage/metrics";
import { clientRef } from "@/lib/convex/clientRef";
import type { BreakdownRow } from "./report";

export const breakdownPageRef = clientRef(api.aiUsage.reports.breakdownPage);
export const breakdownRevisionsRef = clientRef(
  api.aiUsage.reports.breakdownRevisions,
);
type PageArgs = FunctionArgs<typeof breakdownPageRef>;
type RevisionArgs = FunctionArgs<typeof breakdownRevisionsRef>;

/** Requests one staged read may make before it stops as too large. */
export const MAX_BREAKDOWN_PAGES = 400;
/** Full validation rounds before the read reports that usage keeps changing. */
export const MAX_BREAKDOWN_ROUNDS = 3;

export interface StagedBreakdownSource {
  readonly page: (
    args: PageArgs,
  ) => Promise<FunctionReturnType<typeof breakdownPageRef>>;
  readonly revisions: (
    args: RevisionArgs,
  ) => Promise<FunctionReturnType<typeof breakdownRevisionsRef>>;
}

export type StagedBreakdownResult =
  | {
      readonly kind: "EXACT";
      readonly rows: readonly BreakdownRow[];
      /** Server transaction time of the final check: exact as of then. */
      readonly verifiedAt: number;
    }
  | { readonly kind: "CHANGING" }
  | { readonly kind: "TOO_LARGE" }
  | { readonly kind: "TIMEZONE_CHANGED" }
  | { readonly kind: "FAILED" }
  | { readonly kind: "CANCELLED" };

const detailKey = (row: BreakdownRow) =>
  JSON.stringify([
    row.feature,
    row.actorUserId,
    row.warehouseId ?? "",
    row.requestedModel,
    row.environment,
  ]);

/**
 * Reads the breakdown's detail rows for every day of the range in bounded
 * pages, then proves the read is one consistent snapshot: each day's pages
 * must share one revision, and a final single-transaction read of every
 * day's revision must still match. A day that changed is read again, up to
 * MAX_BREAKDOWN_ROUNDS; the result is only EXACT after a matching final
 * read, otherwise CHANGING. Pages are never assumed consistent on their own.
 * `isCurrent` is checked before every request and after every answer.
 */
export async function readStagedBreakdown(
  source: StagedBreakdownSource,
  scope: Omit<PageArgs, "dayIndex" | "cursor">,
  dayCount: number,
  isCurrent: () => boolean,
  onProgress: (pagesRead: number) => void = () => {},
): Promise<StagedBreakdownResult> {
  const { expectedClerkScope, period, from, to, expectedTimezone } = scope;
  const rangeArgs: RevisionArgs = {
    ...(expectedClerkScope ? { expectedClerkScope } : {}),
    ...(period ? { period } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    ...(expectedTimezone !== undefined ? { expectedTimezone } : {}),
  };
  const days = new Map<
    number,
    { revision: number; rows: readonly BreakdownRow[] }
  >();
  let pages = 0;
  try {
    for (let round = 0; round < MAX_BREAKDOWN_ROUNDS; round++) {
      for (let dayIndex = 0; dayIndex < dayCount; dayIndex++) {
        if (days.has(dayIndex)) continue;
        // One day: every page must report the revision of the first.
        let revision: number | null = null;
        let rows: BreakdownRow[] = [];
        let cursor: string | undefined;
        for (;;) {
          if (!isCurrent()) return { kind: "CANCELLED" };
          if (++pages > MAX_BREAKDOWN_PAGES) return { kind: "TOO_LARGE" };
          const page = await source.page({
            ...scope,
            dayIndex,
            ...(cursor ? { cursor } : {}),
          });
          if (!isCurrent()) return { kind: "CANCELLED" };
          onProgress(pages);
          if (!page.ok) return { kind: "FAILED" };
          if ("error" in page.value)
            return page.value.error === "TIMEZONE_CHANGED"
              ? { kind: "TIMEZONE_CHANGED" }
              : { kind: "FAILED" };
          if (revision !== null && page.value.revision !== revision) {
            // The day changed between pages: read it again from the start.
            revision = null;
            rows = [];
            cursor = undefined;
            continue;
          }
          revision = page.value.revision;
          rows.push(...(page.value.rows as readonly BreakdownRow[]));
          if (page.value.continueCursor === null) break;
          cursor = page.value.continueCursor;
        }
        days.set(dayIndex, { revision: revision ?? 0, rows });
      }
      if (!isCurrent()) return { kind: "CANCELLED" };
      const check = await source.revisions(rangeArgs);
      if (!isCurrent()) return { kind: "CANCELLED" };
      if (!check.ok) return { kind: "FAILED" };
      if ("error" in check.value)
        return check.value.error === "TIMEZONE_CHANGED"
          ? { kind: "TIMEZONE_CHANGED" }
          : { kind: "FAILED" };
      const { revisions } = check.value;
      if (revisions.length !== dayCount) return { kind: "FAILED" };
      let stable = true;
      revisions.forEach((value, dayIndex) => {
        if (days.get(dayIndex)?.revision !== value) {
          days.delete(dayIndex);
          stable = false;
        }
      });
      if (!stable) continue;
      // Every day is as of the same final read: merge exactly.
      const merged = new Map<string, BreakdownRow>();
      for (const { rows } of days.values())
        for (const row of rows) {
          const key = detailKey(row);
          const existing = merged.get(key);
          if (!existing) {
            merged.set(key, row);
            continue;
          }
          const sum = addMetrics(existing.metrics, row.metrics);
          if (!sum.ok) return { kind: "FAILED" };
          merged.set(key, { ...existing, metrics: sum.value });
        }
      return {
        kind: "EXACT",
        rows: Array.from(merged.values()),
        verifiedAt: check.value.verifiedAt,
      };
    }
    return { kind: "CHANGING" };
  } catch {
    return isCurrent() ? { kind: "FAILED" } : { kind: "CANCELLED" };
  }
}

export type StagedBreakdownStatus =
  | { readonly kind: "IDLE" }
  | { readonly kind: "READING"; readonly pages: number }
  | StagedBreakdownResult;

/**
 * Runs the staged read for one capped report. `key` identifies its scope
 * (criteria, answered dates and timezone, live access timezone, Clerk
 * scope). Every change of key, including a return to an earlier one
 * (A -> B -> A, or capped -> complete -> capped), starts a new generation:
 * from that render on, only a result of the new generation's own read can
 * be shown, so an earlier exact result never reappears. Unmount abandons a
 * running read. Null means no read is needed.
 */
export function useStagedBreakdown(
  key: string | null,
  input: {
    readonly scope: Omit<PageArgs, "dayIndex" | "cursor">;
    readonly dayCount: number;
  } | null,
): { status: StagedBreakdownStatus; retry: () => void } {
  const convex = useConvex();
  const [attempt, setAttempt] = useState(0);
  const [generation, setGeneration] = useState({ key, value: 0 });
  if (generation.key !== key)
    setGeneration({ key, value: generation.value + 1 });
  const current =
    generation.key === key ? generation.value : generation.value + 1;
  const runKey = key === null ? null : JSON.stringify([key, attempt, current]);
  const [state, setState] = useState<{
    runKey: string | null;
    status: StagedBreakdownStatus;
  }>({ runKey: null, status: { kind: "IDLE" } });
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  useEffect(() => {
    const run = latest.current;
    if (runKey === null || run === null) return;
    let live = true;
    void readStagedBreakdown(
      {
        page: (args) => convex.query(breakdownPageRef, args),
        revisions: (args) => convex.query(breakdownRevisionsRef, args),
      },
      run.scope,
      run.dayCount,
      () => live,
      (pages) => {
        if (live) setState({ runKey, status: { kind: "READING", pages } });
      },
    ).then((result) => {
      if (live && result.kind !== "CANCELLED")
        setState({ runKey, status: result });
    });
    return () => {
      live = false;
    };
  }, [convex, runKey]);
  const status: StagedBreakdownStatus =
    runKey === null
      ? { kind: "IDLE" }
      : state.runKey === runKey
        ? state.status
        : { kind: "READING", pages: 0 };
  return { status, retry: () => setAttempt((value) => value + 1) };
}
