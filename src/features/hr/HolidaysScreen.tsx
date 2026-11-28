"use client";

import { useHrQuery } from "@/hooks/useHrQuery";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import type { RefValue } from "@/lib/convex/clientRef";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { downloadCsv } from "@/lib/csv";

import { formatBusinessDate } from "./format";
import { HrGate, HrInlineError, useHrBack } from "./HrShared";
import { HrToolbar } from "./HrUi";
import { useHrListCriteria } from "./HrListCriteria";
import { FilterRadios } from "@/components/system/FilterRadios";
import { holidayCsv } from "./selfService";

export function HrHolidaysScreen() {
  const t = useTranslations("Hr.holidays");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      <HrGate code={HR_CODES.self}>
        <HolidaysContent />
      </HrGate>
    </>
  );
}

const MIN_YEAR = 1900;
const MAX_YEAR = 2200;

function HolidaysContent() {
  const t = useTranslations("Hr.holidays");
  const access = useHrAccess();
  const locale = useLocale();
  const yearOffset = locale === "th" ? 543 : 0;
  const today = access.today ?? "";
  const currentYear = Number(today.slice(0, 4));
  // The year and Upcoming/Whole year follow the URL, so a reload, Back and
  // a shared link keep the same calendar (UX-101).
  const [criteria, setCriteria] = useHrListCriteria(
    { year: "", view: "" },
    "holidays",
  );
  const asked = /^\d{4}$/.test(criteria.year) ? Number(criteria.year) : null;
  const year =
    asked !== null && asked >= MIN_YEAR && asked <= MAX_YEAR
      ? asked
      : currentYear;
  const outcome = useHrQuery(
    hrRefs.holidays,
    Number.isInteger(year) && year >= MIN_YEAR ? { year } : "skip",
  );
  const thisYear = year === currentYear;
  const wholeYear = !thisYear || criteria.view === "all";
  const go = (next: number) =>
    setCriteria({ year: next === currentYear ? "" : String(next), view: "" });
  return (
    <div className="space-y-group">
      <HrToolbar label={t("yearNavigation")}>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={year <= MIN_YEAR}
            onClick={() => go(year - 1)}
            aria-label={t("previousYear", { year: year - 1 + yearOffset })}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <h2
            className="min-w-24 text-center text-lg font-semibold text-text"
            aria-live="polite"
            data-testid="hr-holidays-year"
          >
            {t("yearHeading", { year: year + yearOffset })}
          </h2>
          <Button
            variant="outline"
            size="sm"
            disabled={year >= MAX_YEAR}
            onClick={() => go(year + 1)}
            aria-label={t("nextYear", { year: year + 1 + yearOffset })}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          {thisYear ? null : (
            <Button variant="ghost" size="sm" onClick={() => go(currentYear)}>
              {t("currentYear")}
            </Button>
          )}
        </div>
        {thisYear ? (
          <FilterRadios
            id="hr-holidays-view"
            label={t("viewLabel")}
            value={wholeYear ? "all" : "upcoming"}
            options={[
              { value: "upcoming", label: t("viewUpcoming") },
              { value: "all", label: t("viewWholeYear") },
            ]}
            onChange={(value) =>
              setCriteria({ view: value === "all" ? "all" : "" })
            }
            wrap
          />
        ) : null}
      </HrToolbar>
      <OutcomeGate outcome={outcome}>
        {({ value }) => (
          <HolidayList
            result={value}
            from={wholeYear ? undefined : today}
            onNextYear={year < MAX_YEAR ? () => go(year + 1) : undefined}
          />
        )}
      </OutcomeGate>
    </div>
  );
}

function HolidayList({
  result,
  from,
  onNextYear,
}: {
  readonly result: RefValue<typeof hrRefs.holidays>;
  /** Upcoming only: holidays on or after this day. */
  readonly from?: string | undefined;
  readonly onNextYear?: (() => void) | undefined;
}) {
  const t = useTranslations("Hr.holidays");
  const locale = useLocale();
  if (!result.ok) return <HrInlineError code={result.code} />;
  const site = result.employee.site?.name ?? "—";
  const shown =
    from === undefined
      ? result.holidays
      : result.holidays.filter((holiday) => holiday.date >= from);
  const groups = new Map<string, typeof result.holidays>();
  for (const holiday of shown) {
    const month = holiday.date.slice(0, 7);
    groups.set(month, [...(groups.get(month) ?? []), holiday]);
  }
  const download = () =>
    downloadCsv(
      `holidays-${result.year}.csv`,
      holidayCsv(
        [t("csvDate"), t("csvName"), t("csvSite")],
        site,
        result.holidays,
      ),
    );
  const past = result.holidays.length - shown.length;
  return (
    <div className="space-y-group">
      <SectionHeader
        title={t("site", { site })}
        description={
          from === undefined
            ? t("count", { count: result.holidays.length })
            : t("upcomingCount", { count: shown.length, past })
        }
        actions={
          <Button
            variant="outline"
            onClick={download}
            disabled={!result.complete || result.holidays.length === 0}
          >
            <Download aria-hidden="true" />
            {t("download")}
          </Button>
        }
      />
      {shown.length === 0 ? (
        <EmptyState
          icon={<CalendarDays />}
          title={t(
            from !== undefined && result.holidays.length > 0
              ? "emptyUpcoming"
              : "empty",
          )}
          body={t(
            from !== undefined && result.holidays.length > 0
              ? "emptyUpcomingHint"
              : "emptyHint",
          )}
          action={
            from !== undefined && onNextYear ? (
              <Button variant="outline" onClick={onNextYear}>
                {t("showNextYear")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Panel className="divide-y divide-border py-0">
          {[...groups].map(([month, holidays]) => (
            <section
              key={month}
              className="py-3"
              aria-labelledby={`hr-holidays-${month}`}
            >
              <h3
                id={`hr-holidays-${month}`}
                className="text-sm font-semibold text-muted"
              >
                {formatBusinessDate(`${month}-01`, locale, {
                  monthOnly: true,
                })}
              </h3>
              <ul className="divide-y divide-border">
                {holidays.map((holiday) => (
                  <li
                    key={holiday.id}
                    className="flex min-h-touch flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <p className="font-medium text-text">{holiday.name}</p>
                      <time
                        dateTime={holiday.date}
                        className="text-sm text-muted"
                      >
                        {formatBusinessDate(holiday.date, locale, {
                          weekday: true,
                        })}
                      </time>
                    </div>
                    {result.nextHoliday?.id === holiday.id ? (
                      <StatusBadge tone="accent" label={t("next")} />
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Panel>
      )}
    </div>
  );
}

/** The home reuses the same site-scoped annual query and crosses the year boundary. */
export function HrUpcomingHoliday({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.holidays");
  const locale = useLocale();
  const year = Number(today.slice(0, 4));
  const outcome = useHrQuery(hrRefs.holidays, { year });
  const current =
    outcome?.ok && outcome.value.ok && "holidays" in outcome.value
      ? outcome.value
      : null;
  const nextOutcome = useHrQuery(
    hrRefs.holidays,
    current?.nextHoliday === null && year < 2200 ? { year: year + 1 } : "skip",
  );
  const next =
    current?.nextHoliday ??
    (nextOutcome?.ok && nextOutcome.value.ok && "holidays" in nextOutcome.value
      ? nextOutcome.value.nextHoliday
      : null);
  if (!current) return null;
  if (
    current.nextHoliday === null &&
    year < 2200 &&
    !(
      nextOutcome?.ok &&
      nextOutcome.value.ok &&
      "holidays" in nextOutcome.value
    )
  )
    return null;
  return (
    <Panel className="space-y-3" aria-label={t("next")}>
      <SectionHeader title={t("next")} />
      <p className="font-semibold text-text">{next?.name ?? t("noUpcoming")}</p>
      {next ? (
        <p className="text-sm text-muted">
          {formatBusinessDate(next.date, locale, { weekday: true })}
        </p>
      ) : null}
      <Link
        href={ROUTES.hrHolidays}
        className="inline-flex min-h-touch items-center text-sm font-medium text-link underline-offset-4 focus-ring hover:underline"
      >
        {t("viewAll")}
      </Link>
    </Panel>
  );
}
