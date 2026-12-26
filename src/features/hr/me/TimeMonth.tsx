"use client";

import { CalendarCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES, hrDayPath, ROUTES } from "@/lib/navigation";

import { isIsoDate } from "../../../../convex/model/hr/calendar";
import { formatBusinessDate } from "../format";
import { HrGate, HrInlineError, useHrBack } from "../HrShared";
import { MonthGrid, monthEnd, type MonthDay } from "../parts/MonthGrid";
import { addMonths } from "../parts/months";
import { shortDate } from "../parts/shortDate";
import { useDayWords } from "../parts/useDayWords";
import { DAY_MARKS, markOf, type MyDay } from "./dayMark";
import { DayPanel } from "./DayPanel";
import { MarkIcon } from "./MarkIcon";
import { useMarkWords } from "./useMarkWords";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** My time as a month of small pictures; a tap opens a day (`/hr/time`). */
export function TimeMonth() {
  const t = useTranslations("Hr.month");
  const locale = useLocale();
  const back = useHrBack();
  const { today = "", timezone = "UTC" } = useHrAccess();
  const params = useQueryParams();
  const askedMonth = params.get("month") ?? "";
  const askedDay = params.get("day") ?? "";
  const now = today.slice(0, 7);
  const day = isIsoDate(askedDay) && askedDay <= today ? askedDay : null;
  // A day names its month, so a link to a day needs nothing else.
  const month =
    day?.slice(0, 7) ??
    (MONTH.test(askedMonth) && askedMonth <= now ? askedMonth : now);
  const [view, setView] = useUrlBackedState<{
    readonly month: string;
    readonly day: string | null;
  }>(`${now}|${askedMonth}|${askedDay}`, { month, day });
  const show = (next: typeof view) => {
    setView(next);
    updateBrowserQuery(
      (query) => {
        if (next.month === now) query.delete("month");
        else query.set("month", next.month);
        if (next.day === null) query.delete("day");
        else query.set("day", next.day);
      },
      { mode: "replace" },
    );
  };
  const turn = (step: number) =>
    show({ month: addMonths(view.month, step), day: null });
  return (
    <>
      {/* As wide as the month, so the arrows stay beside it. */}
      <div className="md:max-w-96">
        <PageHeader
          compact
          title={
            now === ""
              ? t("title")
              : formatBusinessDate(`${view.month}-01`, locale, {
                  monthOnly: true,
                })
          }
          {...back}
        >
          {now === "" ? null : (
            <span className="flex">
              <IconButton label={t("earlier")} onClick={() => turn(-1)}>
                <ChevronLeft aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t("later")}
                disabled={view.month >= now}
                onClick={() => turn(1)}
              >
                <ChevronRight aria-hidden="true" />
              </IconButton>
            </span>
          )}
        </PageHeader>
      </div>
      <HrGate code={HR_CODES.self}>
        <Month
          month={view.month}
          chosen={view.day}
          today={today}
          timezone={timezone}
          onDay={(next) => show({ month: view.month, day: next })}
        />
      </HrGate>
    </>
  );
}

function Month({
  month,
  chosen,
  today,
  timezone,
  onDay,
}: {
  readonly month: string;
  readonly chosen: string | null;
  readonly today: string;
  readonly timezone: string;
  readonly onDay: (date: string) => void;
}) {
  const t = useTranslations("Hr.month");
  const locale = useLocale();
  const words = useDayWords(timezone);
  const wordsOf = useMarkWords(timezone);
  const outcome = useHrQuery(
    hrRefs.myTime,
    { from: `${month}-01`, to: monthEnd(month) },
    // A punch, a correction or a new month asks again; a minute changes nothing.
    false,
  );
  if (outcome?.ok === false)
    return <OutcomeGate outcome={outcome}>{() => null}</OutcomeGate>;
  const value = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  if (outcome?.ok && !outcome.value.ok)
    return <HrInlineError code={outcome.value.code} />;
  const list = value?.days ?? [];
  const marks = new Map(list.map((day) => [day.date, markOf(day)]));
  const days = new Map<string, MonthDay>(
    list.map((day) => {
      const mark = marks.get(day.date) ?? null;
      return [
        day.date,
        {
          label: `${shortDate(day.date, locale, { weekday: true })} · ${wordsOf(day)}`,
          quiet: day.plan.kind !== "SCHEDULED" && day.startAt === null,
          mark: mark === null ? null : <MarkIcon mark={mark} />,
        },
      ];
    }),
  );
  // What needs the person opens by itself, or else the last day.
  const opened: MyDay | undefined =
    list.find((day) => day.date === chosen) ??
    list.filter((day) => marks.get(day.date) === "FIX").at(-1) ??
    list.at(-1);
  const counts = DAY_MARKS.map((mark) => ({
    mark,
    count: list.filter((day) => marks.get(day.date) === mark).length,
  })).filter(({ count }) => count > 0);
  return (
    <div className="grid gap-x-10 gap-y-4 md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
      <div className="space-y-2">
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
          {value !== undefined && value.totals.workedMinutes > 0 ? (
            <li className="tabular-nums">
              {t("worked", {
                time: words.minutes(value.totals.workedMinutes),
              })}
            </li>
          ) : null}
        </ul>
        <MonthGrid
          month={month}
          today={today}
          locale={locale}
          label={t("title")}
          days={days}
          selected={opened?.date ?? null}
          onSelect={onDay}
        />
      </div>
      <div className="space-y-2">
        {opened !== undefined ? (
          <DayPanel
            key={opened.date}
            day={opened}
            today={today}
            timezone={timezone}
          />
        ) : value === undefined ? null : (
          <p className="text-sm leading-6 text-muted">{t("empty")}</p>
        )}
        <div className="-mx-3 flex flex-wrap items-center gap-x-4 max-md:justify-between">
          {opened === undefined ? null : (
            <Button asChild variant="ghost" className="text-link">
              <Link href={hrDayPath(opened.date)}>
                {t("details")}
                <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          )}
          <Button asChild variant="ghost" className="text-link">
            <Link href={ROUTES.hrFrozenPeriods}>
              <CalendarCheck aria-hidden="true" />
              {t("closedPeriods")}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
