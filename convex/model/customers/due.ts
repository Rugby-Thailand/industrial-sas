/**
 * What a customer has coming due, from the delivery dates on jobs in stock.
 * Pure. Dates are business dates (`YYYY-MM-DD`), so text order is date order.
 */
import { addDays } from "../hr/calendar";

export type DueGroup = "LATE" | "TODAY" | "SOON";
export const DUE_GROUPS: readonly DueGroup[] = ["LATE", "TODAY", "SOON"];

export interface DueCounts {
  readonly late: number;
  readonly today: number;
  /** After today, through the warehouse's soon days. */
  readonly soon: number;
  readonly later: number;
  readonly undated: number;
}
export const NOTHING_DUE: DueCounts = {
  late: 0,
  today: 0,
  soon: 0,
  later: 0,
  undated: 0,
};

/** Where one delivery date falls; `later` and `undated` are not due yet. */
export function dueKeyOf(
  deliveryOn: string | undefined,
  today: string,
  soonDays: number,
): keyof DueCounts {
  if (!deliveryOn) return "undated";
  if (deliveryOn < today) return "late";
  if (deliveryOn === today) return "today";
  return deliveryOn <= addDays(today, soonDays) ? "soon" : "later";
}

export const addDue = (
  counts: DueCounts,
  key: keyof DueCounts,
  jobs = 1,
): DueCounts => ({ ...counts, [key]: counts[key] + jobs });

export const sumDue = (counts: readonly DueCounts[]): DueCounts =>
  counts.reduce(
    (sum, each) => ({
      late: sum.late + each.late,
      today: sum.today + each.today,
      soon: sum.soon + each.soon,
      later: sum.later + each.later,
      undated: sum.undated + each.undated,
    }),
    NOTHING_DUE,
  );

export interface DueEntry {
  readonly group: DueGroup;
  /** The earliest delivery date still here. */
  readonly earliestOn: string;
}
export const byUrgency = (a: DueEntry, b: DueEntry) =>
  DUE_GROUPS.indexOf(a.group) - DUE_GROUPS.indexOf(b.group) ||
  a.earliestOn.localeCompare(b.earliestOn);

/**
 * The most urgent entries, at least `limit` of them when there are that many.
 * Entries as urgent as the last one come too: what orders them, the name, is
 * not known yet.
 */
export function mostUrgent<Entry extends DueEntry>(
  entries: readonly Entry[],
  limit: number,
): readonly Entry[] {
  const sorted = [...entries].sort(byUrgency);
  const last = sorted[limit - 1];
  return last
    ? sorted.filter(
        (entry, index) => index < limit || byUrgency(entry, last) === 0,
      )
    : sorted;
}

/** The most urgent group a customer belongs to; null when nothing is due. */
export function dueGroupOf(counts: DueCounts): DueGroup | null {
  if (counts.late) return "LATE";
  if (counts.today) return "TODAY";
  return counts.soon ? "SOON" : null;
}
