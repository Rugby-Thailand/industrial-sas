"use client";

import { useTranslations } from "next-intl";

import { hasChip } from "../../../../convex/model/hr/timeStatus";
import { useDayWords } from "../parts/useDayWords";
import { DAY_MARKS, markOf, type MyDay } from "./dayMark";
import { MarkIcon } from "./MarkIcon";

/** How many days of each kind, and the time worked in all of them. */
export function MarkCounts({
  days,
  workedMinutes,
  timezone,
}: {
  readonly days: readonly MyDay[];
  readonly workedMinutes: number;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.month");
  const words = useDayWords(timezone);
  const marks = days.map(markOf);
  const counts = DAY_MARKS.map((mark) => ({
    mark,
    count:
      mark === "LEAVE"
        ? // Hours of leave on a day that was late count for both.
          days.filter((day) => hasChip(day, "LEAVE")).length
        : marks.filter((one) => one === mark).length,
  })).filter(({ count }) => count > 0);
  return (
    <ul
      aria-label={t("summary")}
      className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-0.5 text-sm leading-6 text-muted"
    >
      {counts.map(({ mark, count }) => (
        <li key={mark} className="flex items-center gap-1.5">
          <MarkIcon mark={mark} />
          {t(`mark.${mark}`)}
          <b className="font-semibold text-text tabular-nums">{count}</b>
        </li>
      ))}
      {workedMinutes > 0 ? (
        <li className="tabular-nums">
          {t("worked", { time: words.minutes(workedMinutes) })}
        </li>
      ) : null}
    </ul>
  );
}
