import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";

import type { HrPageRow } from "../HrPagedList";

/** One decision that waits, told apart by its `source`. */
export type InboxItem = HrPageRow<typeof hrRefs.inboxPage>;
export type ItemOf<Source extends InboxItem["source"]> = Extract<
  InboxItem,
  { readonly source: Source }
>;
type Elsewhere = Extract<
  RefValue<typeof hrRefs.inboxElsewhere>,
  { readonly ok: true }
>;
/** A request that waits for somebody else, which HR may move. */
export type ElsewhereItem = Elsewhere["items"][number];
export type Outcome = Extract<
  RefValue<typeof hrRefs.inboxOutcome>,
  { readonly ok: true }
>;

/** An access change has no version: it is decided once. */
export const versionOf = (item: InboxItem): number =>
  item.source === "ACCESS" ? 0 : item.version;
/** The record, whatever its version. */
export const recordOf = (item: InboxItem): string =>
  `${item.source}:${item.id}`;
/** A record that changed is a new row, so nobody decides what they never saw. */
export const keyOf = (item: InboxItem): string =>
  `${recordOf(item)}:${versionOf(item)}`;

/** Yes, or one of the two ways to say no. */
export type Answer = "YES" | "RETURN" | "REJECT";
/** What yes and no mean for a row. */
export type Verbs = "DECISION" | "CANCELLATION" | "AGREEMENT";

export const verbsOf = (item: InboxItem): Verbs =>
  item.source === "ACCESS" || item.source === "CORRECTION"
    ? "DECISION"
    : item.purpose === "CANCELLATION"
      ? "CANCELLATION"
      : item.source === "REQUEST" && item.agrees
        ? "AGREEMENT"
        : "DECISION";

/**
 * The ways to say no that the command accepts. Leave the law gives can go
 * back only once it no longer fits the calendar or the employment.
 */
export function refusalsOf(
  item: InboxItem,
  noLongerFits: boolean,
): readonly Exclude<Answer, "YES">[] {
  const verbs = verbsOf(item);
  if (item.source === "ACCESS" || verbs === "AGREEMENT") return ["REJECT"];
  if (item.source === "CORRECTION" || verbs === "CANCELLATION")
    return ["RETURN"];
  if (item.source === "LEAVE" && !item.canDecline && !noLongerFits) return [];
  return ["RETURN", "REJECT"];
}

/** Money and access are read before they are decided. */
export const opensFirst = (item: InboxItem): boolean =>
  item.source === "ACCESS" ||
  (item.source === "REQUEST" &&
    (item.kind === "EXPENSE" || item.kind === "ADVANCE"));

/**
 * The rows to draw. A row somebody is working on keeps its place after the
 * list has let go of it, and hides a newer version of itself until then.
 */
export function mergeRows(
  before: readonly InboxItem[],
  live: readonly InboxItem[],
  busy: ReadonlySet<string>,
): readonly InboxItem[] {
  const liveKeys = new Set(live.map(keyOf));
  const kept = new Map(
    before.flatMap((item, index) =>
      busy.has(keyOf(item)) && !liveKeys.has(keyOf(item))
        ? [[recordOf(item), index] as const]
        : [],
    ),
  );
  const rows = live.filter((item) => !kept.has(recordOf(item)));
  for (const index of kept.values()) {
    // After the nearest row above it that is still there.
    let at = 0;
    for (let above = index - 1; above >= 0; above -= 1) {
      const place = rows.findIndex(
        (row) => keyOf(row) === keyOf(before[above]!),
      );
      if (place < 0) continue;
      at = place + 1;
      break;
    }
    rows.splice(at, 0, before[index]!);
  }
  return rows.length === before.length &&
    rows.every((row, index) => row === before[index])
    ? before
    : rows;
}
