import { minuteOf, type LineMark } from "../parts/dayLine";
import type { ItemOf } from "./items";

/** The shift, the time asked for, and on top of it what the clock recorded. */
export function correctionMarks(
  item: Pick<
    ItemOf<"CORRECTION">,
    "businessDate" | "proposed" | "clocked" | "planned"
  >,
  timezone: string,
): readonly LineMark[] {
  const at = (instant: number) =>
    minuteOf(instant, item.businessDate, timezone);
  const { planned, clocked, proposed } = item;
  const marks: LineMark[] = [];
  if (planned.startAt !== null && planned.endAt !== null)
    marks.push({
      kind: "SHIFT",
      from: at(planned.startAt),
      to: at(planned.endAt),
    });
  const asked = { from: at(proposed.startAt), to: at(proposed.endAt) };
  marks.push({ kind: "MISSING", ...asked });
  if (clocked.startAt !== null && clocked.endAt !== null) {
    // Only what stays: a correction may also take time away.
    const from = Math.max(asked.from, at(clocked.startAt));
    const to = Math.min(asked.to, at(clocked.endAt));
    if (to > from) marks.push({ kind: "WORKED", from, to });
  }
  return marks;
}

/** Which of the two times the correction changes. */
export const changedTimes = ({
  clocked,
  proposed,
}: Pick<ItemOf<"CORRECTION">, "clocked" | "proposed">) => ({
  start: clocked.startAt !== proposed.startAt,
  end: clocked.endAt !== proposed.endAt,
});
