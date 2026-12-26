"use client";

import { useState } from "react";

import { useHrClockRefresh, useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrPagedQuery } from "../HrPagedList";
import type { CountedGroup } from "../parts/StatusBar";

/** Answers this far apart no longer speak of the same moment. */
const APART_MS = 60_000;

interface Moment {
  readonly now: number;
  readonly refreshAt: number;
}

/** When to read all of them again: the first is due, or one ran ahead. */
function dueOf(answers: readonly (Moment | undefined)[]): number | undefined {
  const known = answers.filter((answer) => answer !== undefined);
  if (known.length === 0) return undefined;
  const read = known.map(({ now }) => now);
  return Math.max(...read) - Math.min(...read) >= APART_MS
    ? Math.min(...read)
    : Math.min(...known.map(({ refreshAt }) => refreshAt));
}

/**
 * The numbers and the lists behind them. The server answers each on its own,
 * so they share one clock: whatever makes one of them old reads all again.
 */
export function useTeamAnswers({
  allowed,
  site,
  group,
  entry,
}: {
  readonly allowed: boolean;
  readonly site: { readonly warehouseId?: string };
  readonly group: CountedGroup | "ALL";
  readonly entry: string | null;
}) {
  const [due, setDue] = useState<number>();
  const [acted, setActed] = useState(0);
  const clock = Math.max(useHrClockRefresh(allowed, due), acted);
  const all = group === "ALL";
  const groups = useHrQuery(hrRefs.teamGroups, allowed ? site : "skip", clock);
  // Problems have a list of their own, so a page of others never hides one.
  const open = useHrPagedQuery(
    hrRefs.teamPage,
    allowed && all ? { ...site, part: "FIX" } : "skip",
    "team-open",
    entry,
    clock,
  );
  const rest = useHrPagedQuery(
    hrRefs.teamPage,
    allowed ? { ...site, part: all ? "REST" : group } : "skip",
    "team",
    entry,
    clock,
  );
  const lists = all ? [open, rest] : [rest];
  const counts = groups?.ok && groups.value.ok ? groups.value : undefined;
  const next = dueOf([
    counts,
    ...lists.map(({ view }) =>
      view.kind === "ready" ? view.value : undefined,
    ),
  ]);
  if (next !== due) setDue(next);
  return {
    counts,
    lists,
    /** The reader changed something: all of it again, as of now. */
    refresh: () => setActed(Date.now()),
  };
}

export type TeamLists = ReturnType<typeof useTeamAnswers>["lists"];
