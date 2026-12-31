"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { CountBadge } from "@/components/ui/CountBadge";
import { RowList } from "@/components/ui/ListRow";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { cn } from "@/lib/utils";
import {
  ALL,
  inOrder,
  LATE,
  NO_DAY,
  tabOf,
  type DatedJob,
  type JobDay,
} from "./jobDays";
import { useDayWords } from "./useDayWords";

interface MovedDay {
  /** Null: it had no day. */
  readonly from: string | null;
  /** Null: its day was taken off. */
  readonly to: string | null;
  readonly rev: number;
  readonly fromLate: boolean;
}

interface ByDay<Job extends DatedJob> {
  readonly days: readonly JobDay<Job>[];
  readonly origin?:
    { day: string | null; late: boolean; content: ReactNode } | undefined;
  readonly moved?: MovedDay | undefined;
  readonly children: (job: Job) => ReactNode;
}

/**
 * Jobs under the day they leave, late days first, and one tab per day. Jobs
 * without a day have the last tab.
 */
export function JobsByDay<Job extends DatedJob>({
  days,
  origin,
  moved,
  children,
}: ByDay<Job>) {
  const t = useTranslations("PalletsFloor.jobs");
  const id = useId();
  const { short } = useDayWords();
  const [chosen, setChosen] = useState(ALL);
  const counts = new Map<string, number>();
  for (const day of days)
    counts.set(tabOf(day), (counts.get(tabOf(day)) ?? 0) + day.jobs.length);
  // The last job of the day that was chosen has left.
  const value = counts.has(chosen) ? chosen : ALL;
  const shown = days.filter((day) => value === ALL || tabOf(day) === value);
  if (origin && !days.some((day) => day.day === origin.day) && value === ALL) {
    shown.push({ day: origin.day, late: origin.late, jobs: [] });
    shown.sort(inOrder);
  }
  return (
    <>
      <TabList
        id={id}
        low
        onePanel
        label={t("days")}
        value={value}
        onValueChange={setChosen}
        tabs={[
          { value: ALL, label: t("all") },
          ...[...counts].map(([tab, count]) => ({
            value: tab,
            label:
              tab === LATE ? (
                <span className="text-danger">{t("late")}</span>
              ) : tab === NO_DAY ? (
                t("noDay")
              ) : (
                short(tab)
              ),
            badge: (
              <CountBadge
                count={count}
                tone={tab === LATE ? "danger" : "neutral"}
                label={t("jobs", { count })}
              />
            ),
          })),
        ]}
      />
      <div {...tabPanelProps(id, value, { shared: true })}>
        <JobDays days={shown} origin={origin} moved={moved}>
          {children}
        </JobDays>
      </div>
    </>
  );
}

/** The same without tabs. */
export function JobDays<Job extends DatedJob>({
  days,
  origin,
  moved,
  children,
}: ByDay<Job>) {
  const id = useId();
  return days.map((day) => (
    <section
      key={day.day}
      aria-labelledby={`${id}-${day.day ?? NO_DAY}`}
      className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2 border-t border-border first:border-t-0 sm:grid-cols-[3.5rem_minmax(0,1fr)]"
    >
      <DayHead
        id={`${id}-${day.day ?? NO_DAY}`}
        day={day}
        torn={moved?.to === day.day ? moved : undefined}
      />
      <div className="min-w-0">
        {origin?.day === day.day ? origin.content : null}
        {day.jobs.length ? (
          <RowList flush>{day.jobs.map(children)}</RowList>
        ) : null}
      </div>
    </section>
  ));
}

function DayHead({
  id,
  day: { day, late },
  torn,
}: {
  readonly id: string;
  readonly day: JobDay<DatedJob>;
  readonly torn?: MovedDay | undefined;
}) {
  const t = useTranslations("PalletsFloor.jobs");
  const words = useDayWords();
  const from = torn?.from;
  return (
    <h2
      id={id}
      aria-label={
        day === null
          ? t("noDay")
          : late
            ? t("lateSince", { day: words.full(day) })
            : words.full(day)
      }
      className={cn(
        "sticky top-0 self-start pt-2 text-center",
        late ? "text-danger" : "text-text",
      )}
    >
      {day === null ? (
        <span className="block text-xs leading-4 font-medium">
          {t("noDay")}
        </span>
      ) : (
        <>
          <span className="block text-xs leading-4 font-medium">
            {late ? t("late") : words.weekday(day)}
          </span>
          <span className="block text-xl leading-6 font-semibold tabular-nums">
            {words.date(day)}
          </span>
          <span className="block text-xs leading-4 font-normal text-muted">
            {words.month(day)}
          </span>
        </>
      )}
      {torn && from ? (
        <span
          key={torn.rev}
          aria-hidden="true"
          className={cn(
            "calendar-tear pointer-events-none absolute inset-x-0 top-1 z-1 hidden rounded-md border border-border bg-surface py-1 text-center shadow-xs",
            torn.fromLate ? "text-danger" : "text-text",
          )}
        >
          <span className="block text-xs leading-4 font-medium">
            {torn.fromLate ? t("late") : words.weekday(from)}
          </span>
          <span className="block text-xl leading-6 font-semibold tabular-nums">
            {words.date(from)}
          </span>
          <span className="block text-xs leading-4 font-normal text-muted">
            {words.month(from)}
          </span>
        </span>
      ) : null}
    </h2>
  );
}
