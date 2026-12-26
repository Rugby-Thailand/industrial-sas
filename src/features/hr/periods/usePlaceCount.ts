"use client";

import { useConvex, type ConvexReactClient } from "convex/react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { hrRefs } from "@/lib/convex/hrApi";

import type { PeriodItem } from "./month";
import type { PeriodPreview } from "./preview";
import { joinReadiness, readinessOf, type Readiness } from "./readiness";

/** 2,000 people at 50 a page; a page of the roster never spans more steps. */
const MAX_STEPS = 60;
const FUTURE = "PERIOD_INCLUDES_FUTURE";

/** Coming back sooner than this reads nobody again. */
const RECOUNT_AFTER_MS = 10_000;

interface LargeCount {
  readonly reading: Promise<Readiness>;
  readonly startedAt: number;
  finished: boolean;
}
/** Counts already read while the page is open, by period and version. */
export type LargeCounts = Map<string, LargeCount>;

async function readLarge(
  client: ConvexReactClient,
  periodId: string,
  ended: boolean,
): Promise<Readiness> {
  let count: Readiness = { total: 0, left: [] };
  let cursor: string | undefined;
  let scanCursor: string | undefined;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const outcome = await client.query(hrRefs.periodDraftEmployeesPage, {
      periodId,
      pageSize: 50,
      ...(cursor === undefined ? {} : { cursor }),
      ...(scanCursor === undefined ? {} : { scanCursor }),
    });
    if (!outcome.ok || !outcome.value.ok) break;
    const page = outcome.value;
    if (page.status === "scanning") {
      scanCursor = page.scanCursor;
      continue;
    }
    if (page.status !== "ready") break;
    count = joinReadiness(
      count,
      readinessOf(
        page.page.flatMap((person) => person.rows),
        ended,
      ),
    );
    if (page.isDone) return count;
    cursor = page.continueCursor;
    scanCursor = undefined;
  }
  throw new Error("The people of this period could not all be read");
}

/**
 * A workplace too large for one read, counted a page at a time. It is not a
 * subscription: `counts` keeps the reading while the reader goes from one
 * workplace to another, and it is taken again when they ask for it or, with
 * `follow`, when they come back to the window.
 */
function useLargeCount(
  period: PeriodItem,
  ended: boolean | null,
  counts: LargeCounts,
  follow: boolean,
) {
  const client = useConvex();
  const key =
    ended === null ? null : `${period.id}:${period.draftVersion}:${ended}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    readonly key: string;
    readonly count: Readiness | null;
    readonly attempt: number;
  }>();
  const periodId = period.id;
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let entry = counts.get(key);
    if (!entry) {
      entry = {
        reading: readLarge(client, periodId, key.endsWith("true")),
        startedAt: Date.now(),
        finished: false,
      };
      counts.set(key, entry);
    }
    const own = entry;
    own.reading.then(
      (count) => {
        own.finished = true;
        if (live) setState({ key, count, attempt });
      },
      () => {
        if (counts.get(key) === own) counts.delete(key);
        if (live) setState({ key, count: null, attempt });
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, client, counts, key, periodId]);

  useEffect(() => {
    if (!follow || key === null) return;
    const comeBack = () => {
      if (document.visibilityState !== "visible") return;
      const latest = Date.now() - RECOUNT_AFTER_MS;
      // The others too, so that choosing one counts it again.
      for (const [other, entry] of counts)
        if (entry.finished && entry.startedAt <= latest) counts.delete(other);
      if (!counts.has(key)) setAttempt((value) => value + 1);
    };
    // Another tab in front hides the page; another window only takes the focus.
    document.addEventListener("visibilitychange", comeBack);
    window.addEventListener("focus", comeBack);
    return () => {
      document.removeEventListener("visibilitychange", comeBack);
      window.removeEventListener("focus", comeBack);
    };
  }, [counts, follow, key]);

  const recount = useCallback(() => {
    if (key !== null) counts.delete(key);
    setAttempt((value) => value + 1);
  }, [counts, key]);
  const retry = useCallback(() => {
    setState(undefined);
    recount();
  }, [recount]);
  const known = key !== null && state?.key === key ? state : undefined;
  return {
    count: known?.count ?? undefined,
    failed: known?.count === null,
    retry,
    recount: known?.count ? recount : undefined,
    recounting: known !== undefined && known.attempt !== attempt,
  };
}

export interface PlaceCount {
  readonly count: Readiness | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
  /** Absent when the count follows by itself, or there is none yet. */
  readonly recount: (() => void) | undefined;
  /** The count shown is the last one; a new one is on its way. */
  readonly recounting: boolean;
  /** Its last day has not passed. */
  readonly future: boolean;
}

/** How many people of a workplace are finished, and who is left. */
export function usePlaceCount(
  period: PeriodItem,
  preview: PeriodPreview | undefined,
  counts: LargeCounts,
  /** Count a large workplace again when the reader comes back. */
  follow = false,
): PlaceCount {
  const view = preview?.view;
  const small = useMemo(
    () =>
      view?.kind === "DRAFT"
        ? readinessOf(view.rows, view.blocker !== FUTURE)
        : undefined,
    [view],
  );
  const large = useLargeCount(
    period,
    view?.kind === "PAGED" ? view.blocker !== FUTURE : null,
    counts,
    follow,
  );
  return {
    count: small ?? large.count,
    failed: large.failed,
    retry: large.retry,
    recount: large.recount,
    recounting: large.recounting,
    future:
      (view?.kind === "DRAFT" || view?.kind === "PAGED") &&
      view.blocker === FUTURE,
  };
}
