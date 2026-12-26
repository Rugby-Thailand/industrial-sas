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

/** Counts already read while the page is open, by period and version. */
export type LargeCounts = Map<string, Promise<Readiness>>;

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
 * A workplace too large for one read, counted a page at a time. Read once on
 * opening, not as a subscription; `counts` keeps the reading while the reader
 * goes from one workplace to another.
 */
function useLargeCount(
  period: PeriodItem,
  ended: boolean | null,
  counts: LargeCounts,
) {
  const client = useConvex();
  const key =
    ended === null ? null : `${period.id}:${period.draftVersion}:${ended}`;
  const [state, setState] = useState<{
    readonly key: string;
    readonly count: Readiness | null;
  }>();
  const [attempt, setAttempt] = useState(0);
  const periodId = period.id;
  useEffect(() => {
    if (key === null) return;
    let live = true;
    let reading = counts.get(key);
    if (!reading) {
      reading = readLarge(client, periodId, key.endsWith("true"));
      counts.set(key, reading);
    }
    reading.then(
      (count) => {
        if (live) setState({ key, count });
      },
      () => {
        counts.delete(key);
        if (live) setState({ key, count: null });
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, client, counts, key, periodId]);
  const retry = useCallback(() => {
    setState(undefined);
    setAttempt((value) => value + 1);
  }, []);
  const known = key !== null && state?.key === key ? state : undefined;
  return {
    count: known?.count ?? undefined,
    failed: known?.count === null,
    retry,
  };
}

export interface PlaceCount {
  readonly count: Readiness | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
  /** Its last day has not passed. */
  readonly future: boolean;
}

/** How many people of a workplace are finished, and who is left. */
export function usePlaceCount(
  period: PeriodItem,
  preview: PeriodPreview | undefined,
  counts: LargeCounts,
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
  );
  return {
    count: small ?? large.count,
    failed: large.failed,
    retry: large.retry,
    future:
      (view?.kind === "DRAFT" || view?.kind === "PAGED") &&
      view.blocker === FUTURE,
  };
}
