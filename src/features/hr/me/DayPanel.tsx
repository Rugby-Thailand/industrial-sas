"use client";

import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrError } from "../HrShared";
import { axisOf, dayMarks, shiftOf } from "../parts/dayLine";
import { KIND_ICON } from "../parts/requestKinds";
import { shortDate } from "../parts/shortDate";
import { TimeAxis, TimeBar } from "../parts/TimeBar";
import { useDayWords } from "../parts/useDayWords";
import { fixHref, SENT_HREF } from "../requests/look";
import { markOf, type MyDay } from "./dayMark";
import { MarkIcon } from "./MarkIcon";
import { useMarkWords } from "./useMarkWords";

const FixIcon = KIND_ICON.TIME_FIX;

/** The day already shows what it was, so these say only what follows. */
type ShortReason = "HR_DAY_ON_APPROVED_LEAVE" | "HR_PERIOD_CLOSED";
const SHORT: ReadonlySet<string> = new Set<ShortReason>([
  "HR_DAY_ON_APPROVED_LEAVE",
  "HR_PERIOD_CLOSED",
]);

/** The times of one day, and asking to fix them or why that cannot be. */
export function DayPanel({
  day,
  today,
  timezone,
}: {
  readonly day: MyDay;
  readonly today: string;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.month");
  const locale = useLocale();
  const words = useDayWords(timezone);
  const wordsOf = useMarkWords(timezone);
  const [now] = useState(() => Date.now());
  const mark = markOf(day);
  const marks = dayMarks(day, timezone, now);
  const axis = axisOf(marks);
  const shift = shiftOf(day);
  const title = shortDate(day.date, locale, { weekday: true });
  const facts = [
    ...(shift === null
      ? []
      : [t("shift", { start: shift.startTime, end: shift.endTime })]),
    ...(day.workedMinutes > 0
      ? [t("worked", { time: words.minutes(day.workedMinutes) })]
      : []),
    ...(day.overtimeMinutes > 0
      ? [t("overtime", { time: words.minutes(day.overtimeMinutes) })]
      : []),
  ];
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 text-sm leading-6">
        <h2 className="font-semibold text-text">{title}</h2>
        <p className="flex items-center gap-1.5 text-text">
          {mark === null ? null : <MarkIcon mark={mark} />}
          {wordsOf(day)}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {day.startAt === null ? null : (
          <p className="text-2xl leading-9 font-semibold text-text tabular-nums">
            {words.time(day.startAt)} –{" "}
            {day.endAt !== null
              ? words.time(day.endAt)
              : day.chips.includes("WORKING")
                ? "…"
                : "?"}
          </p>
        )}
        {/* Today is still running; the clock on Today is the way to end it. */}
        {day.date === today && mark !== "FIX" && mark !== "WAITING" ? null : (
          <Fix day={day} urgent={mark === "FIX"} />
        )}
      </div>
      {marks.length === 0 ? null : (
        <div className="max-w-xl">
          <TimeBar marks={marks} axis={axis} label={words.exact(day)} />
          <TimeAxis axis={axis} />
        </div>
      )}
      {facts.length === 0 ? null : (
        <p className="text-sm leading-6 text-muted">{facts.join(" · ")}</p>
      )}
    </section>
  );
}

function Fix({
  day,
  urgent,
}: {
  readonly day: MyDay;
  /** A time is missing, so this is what the page is opened for. */
  readonly urgent: boolean;
}) {
  const t = useTranslations("Hr.month");
  const reasonOf = useHrError();
  const answer = useHrQuery(
    hrRefs.ownDays,
    { from: day.date, to: day.date },
    false,
  );
  const own = answer?.ok && answer.value.ok ? answer.value.items[0] : undefined;
  // Before the answer the button keeps its place, and says nothing yet.
  const code = own !== undefined && "noFix" in own ? own.noFix : undefined;
  if (answer !== undefined && code === undefined) return null;
  if (code === "CORRECTION_ALREADY_PENDING")
    return (
      <Button asChild variant="ghost" className="-mr-3 text-link">
        <Link href={SENT_HREF}>
          {t("seeRequest")}
          <ChevronRight aria-hidden="true" />
        </Link>
      </Button>
    );
  if (typeof code === "string")
    return (
      <p className="min-w-0 text-sm leading-6 text-muted">
        {SHORT.has(code) ? t(`why.${code as ShortReason}`) : reasonOf(code)}
      </p>
    );
  const words = (
    <>
      <FixIcon aria-hidden="true" />
      {t("askFix")}
    </>
  );
  const look = urgent
    ? { variant: "default" as const }
    : { variant: "ghost" as const, className: "-mr-3 text-link" };
  return code === undefined ? (
    <Button type="button" disabled {...look}>
      {words}
    </Button>
  ) : (
    <Button asChild {...look}>
      <Link href={fixHref(day.date)}>{words}</Link>
    </Button>
  );
}
