import { destinationHref, hrReviewPath } from "@/lib/navigation";

/** What the count needs of a day; both the preview and its pages have it. */
interface DayRow {
  readonly employeeId: string;
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly businessDate: string;
  readonly status: string;
  readonly issue?: string | undefined;
}

/** Somebody whose days hold the period open, with the first day to look at. */
export interface PersonLeft {
  readonly employeeId: string;
  readonly name: string;
  readonly date: string;
  readonly status: string;
  readonly issue: string | undefined;
  /** Further days of the same person. */
  readonly more: number;
}

/** People finished, out of all, and who is left. */
export interface Readiness {
  readonly total: number;
  readonly left: readonly PersonLeft[];
}

/**
 * Counts people, not days. A person is finished when no day needs somebody's
 * decision. A day that has not come yet, or a shift that is still running,
 * holds a person back only when nothing else does (`waiting`), so the ring of
 * a month in progress shows the work there is and not the calendar.
 */
export function readinessOf(
  rows: readonly DayRow[],
  waiting: boolean,
): Readiness {
  const people = new Set<string>();
  const left = new Map<string, PersonLeft>();
  for (const row of rows) {
    people.add(row.employeeId);
    if (row.status !== "EXCEPTION" && !(waiting && row.status !== "READY"))
      continue;
    const known = left.get(row.employeeId);
    left.set(
      row.employeeId,
      known === undefined
        ? {
            employeeId: row.employeeId,
            name: row.employeeName,
            date: row.businessDate,
            status: row.status,
            issue: row.issue,
            more: 0,
          }
        : // The rows come in date order; a day to decide goes before a wait.
          known.status !== "EXCEPTION" && row.status === "EXCEPTION"
          ? {
              ...known,
              date: row.businessDate,
              status: row.status,
              issue: row.issue,
              more: known.more + 1,
            }
          : { ...known, more: known.more + 1 },
    );
  }
  return { total: people.size, left: [...left.values()] };
}

/** Joins the pages of a workplace too large for one read. */
export const joinReadiness = (a: Readiness, b: Readiness): Readiness => ({
  total: a.total + b.total,
  left: [...a.left, ...b.left],
});

/**
 * Where a person's first open day is put right: work outside the dates of
 * employment on the person, everything else in Review. Null when there is
 * nothing to do but wait, or the reader may not do it.
 */
export function fixHref(
  person: Pick<PersonLeft, "employeeId" | "date" | "status" | "issue">,
  can: { readonly review: boolean; readonly people: boolean },
): string | null {
  if (person.issue === "OUTSIDE_EMPLOYMENT")
    return can.people
      ? destinationHref({
          key: "hr.employeeEdit",
          employeeId: person.employeeId,
          focus: "details",
        })
      : null;
  return can.review && person.status === "EXCEPTION"
    ? hrReviewPath({ employeeId: person.employeeId, date: person.date })
    : null;
}
