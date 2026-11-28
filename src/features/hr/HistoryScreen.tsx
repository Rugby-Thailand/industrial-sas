"use client";

import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
} from "lucide-react";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES, ROUTES, hrDayPath } from "@/lib/navigation";

import { addDays, formatBusinessDate } from "./format";
import {
  CorrectionBadge,
  DayStatusBadge,
  Duration,
  HrGate,
  HrInlineError,
  HrQueryState,
  PlanText,
  TimeText,
  useHrBack,
} from "./HrShared";
import { HrActionCard } from "./HrActionCard";
import { useHrListCriteria } from "./HrListCriteria";
import { monthRange } from "./selfService";
import {
  filterRangeIssue,
  HrFilterRange,
  type FilterRange,
} from "./HrFilterRange";
import { HrDisclosure, HrToolbar } from "./HrUi";

export function HrHistoryScreen() {
  const t = useTranslations("Hr.history");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back}>
        <Button asChild variant="outline">
          <Link href={ROUTES.hrFrozenPeriods}>{t("closedPeriods")}</Link>
        </Button>
      </PageHeader>
      <HrGate code={HR_CODES.self}>
        <HistoryContent />
      </HrGate>
    </>
  );
}

/** A bounded inclusive date range, at most 31 days, chosen by the user. */
export function DateRangeFields({
  from,
  to,
  onChange,
  max,
}: {
  readonly from: string;
  readonly to: string;
  readonly onChange: (range: { from: string; to: string }) => void;
  readonly max?: string;
}) {
  const t = useTranslations("Hr.range");
  const id = useId();
  return (
    <fieldset className="grid w-full grid-cols-2 gap-x-3 gap-y-1 sm:w-auto sm:grid-cols-[11rem_11rem]">
      <legend className="sr-only">{t("legend")}</legend>
      <div className="min-w-0">
        <FormField id={`${id}-from`} label={t("from")}>
          {(field) => (
            <Input
              {...field}
              type="date"
              value={from}
              {...(max === undefined ? {} : { max })}
              onChange={(event) => onChange({ from: event.target.value, to })}
            />
          )}
        </FormField>
      </div>
      <div className="min-w-0">
        <FormField id={`${id}-to`} label={t("to")}>
          {(field) => (
            <Input
              {...field}
              type="date"
              value={to}
              {...(max === undefined ? {} : { max })}
              onChange={(event) => onChange({ from, to: event.target.value })}
            />
          )}
        </FormField>
      </div>
      <p className="col-span-2 text-xs text-muted">{t("hint")}</p>
    </fieldset>
  );
}

/** Period and status filter in the URL, so Day → Back keeps the view. */
const LIST_DEFAULTS = { from: "", to: "", status: "" } as const;
const FILTERS = ["ALL", "READY", "EXCEPTION", "IN_PROGRESS"] as const;

function HistoryContent() {
  const t = useTranslations("Hr.historySummary");
  const id = useId();
  const access = useHrAccess();
  const today = access.today ?? "";
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "history",
  );
  // A malformed or partial URL range falls back to the current month; the
  // server still validates the bounds and length of any chosen range.
  const range =
    criteria.from &&
    criteria.to &&
    filterRangeIssue(criteria, today) === undefined
      ? { from: criteria.from, to: criteria.to }
      : (monthRange(today.slice(0, 7), today) ?? {
          from: addDays(today, -13),
          to: today,
        });
  // The fields being edited. A bound that is cleared or not yet complete
  // stays local (the URL and the query keep the last complete range), so the
  // fallback never overwrites what is being typed nor its counterpart. Any
  // URL change — a complete edit, a month pick, Back/Forward to another
  // entry, a remount — restores the fields from the URL.
  const [fields, setFields] = useUrlBackedState(
    `${entry ?? ""}|${criteria.from}|${criteria.to}`,
    range,
  );
  const setRange = (next: { from: string; to: string }) => {
    setFields(next);
    setCriteria({ from: next.from, to: next.to });
  };
  const editRange = (next: { from: string; to: string }) => {
    setFields(next);
    if (filterRangeIssue(next, today) === undefined)
      setCriteria({ from: next.from, to: next.to }, true);
  };
  const filter = (FILTERS as readonly string[]).includes(criteria.status)
    ? criteria.status
    : "ALL";
  const setFilter = (next: string) =>
    setCriteria({ status: next === "ALL" ? "" : next });
  const calendarMonth = (span: FilterRange) => {
    const month = span.from.slice(0, 7);
    const bounds = monthRange(month, today);
    return bounds?.from === span.from && bounds.to === span.to ? month : "";
  };
  const fieldMonth = calendarMonth(fields);
  const committedMonth = calendarMonth(range);
  const outcome = useHrQuery(hrRefs.history, range);
  return (
    <div className="space-y-4">
      <HistoryMonthStepper
        month={range.from.slice(0, 7)}
        whole={committedMonth !== ""}
        today={today}
        onChange={setRange}
      />
      {/* A month is the usual lookup; a custom range stays one tap away. */}
      <HrDisclosure label={t("customRange")} defaultOpen={fieldMonth === ""}>
        <HrToolbar className="items-start">
          <HrFilterRange
            id={`${id}-range`}
            {...fields}
            max={today}
            onChange={editRange}
            onPreset={setRange}
          />
          <HistoryMonthFilter
            id={id}
            label={t("month")}
            value={fieldMonth}
            today={today}
            onChange={setRange}
          />
        </HrToolbar>
      </HrDisclosure>
      <HrQueryState outcome={outcome}>
        {() =>
          outcome?.ok ? (
            <HistorySummary
              result={outcome.value}
              filter={filter}
              setFilter={setFilter}
            />
          ) : null
        }
      </HrQueryState>
    </div>
  );
}

/** Shifts a YYYY-MM month by whole months. */
function shiftMonth(month: string, delta: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCMonth(date.getUTCMonth() + delta, 1);
  return date.toISOString().slice(0, 7);
}

/** Previous/next month in one tap; each step is its own history entry. */
function HistoryMonthStepper({
  month,
  whole,
  today,
  onChange,
}: {
  readonly month: string;
  /** False when the current range is a custom span inside `month`. */
  readonly whole: boolean;
  readonly today: string;
  readonly onChange: (range: FilterRange) => void;
}) {
  const t = useTranslations("Hr.historySummary");
  const locale = useLocale();
  const current = month || today.slice(0, 7);
  const go = (target: string) => {
    const next = monthRange(target, today);
    if (next && filterRangeIssue(next, today) === undefined) onChange(next);
  };
  const latest = today.slice(0, 7);
  const previous = shiftMonth(current, -1);
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      data-testid="hr-history-month"
    >
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("previousMonth")}
        disabled={!monthRange(previous, today)}
        onClick={() => go(previous)}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <p
        aria-live="polite"
        className="min-w-36 text-center text-base font-semibold text-text"
      >
        {formatBusinessDate(`${current}-01`, locale, { monthOnly: true })}
        {whole ? null : (
          <span className="block text-xs font-normal text-muted">
            {t("customRangeActive")}
          </span>
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("nextMonth")}
        disabled={current >= latest}
        onClick={() => go(shiftMonth(current, 1))}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
      {whole ? null : (
        <Button type="button" variant="ghost" onClick={() => go(current)}>
          {t("wholeMonth")}
        </Button>
      )}
    </div>
  );
}

function HistoryMonthFilter({
  id,
  label,
  value,
  today,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly today: string;
  readonly onChange: (range: FilterRange) => void;
}) {
  const [month, setMonth] = useUrlBackedState(value, value);
  return (
    <FormField id={id} label={label}>
      {(field) => (
        <Input
          {...field}
          type="text"
          placeholder="YYYY-MM"
          maxLength={7}
          autoComplete="off"
          value={month}
          onChange={(event) => {
            const value = event.target.value;
            setMonth(value);
            const next = monthRange(value, today);
            if (next && filterRangeIssue(next, today) === undefined)
              onChange(next);
          }}
          className="sm:w-40"
        />
      )}
    </FormField>
  );
}

type HistoryRow = Extract<
  RefValue<typeof hrRefs.history>,
  { ok: true }
>["rows"][number];

function HistorySummary({
  result,
  filter,
  setFilter,
}: {
  readonly result: RefValue<typeof hrRefs.history>;
  readonly filter: string;
  readonly setFilter: (filter: string) => void;
}) {
  const t = useTranslations("Hr.historySummary");
  if (!result.ok) return <HrInlineError code={result.code} />;
  const rows = result.rows.filter(
    (row) => filter === "ALL" || row.status === filter,
  );
  const metrics = [
    { key: "ALL", icon: CalendarDays, count: result.rows.length },
    {
      key: "READY",
      icon: CheckCircle2,
      count: result.rows.filter((row) => row.status === "READY").length,
    },
    {
      key: "EXCEPTION",
      icon: CircleAlert,
      count: result.rows.filter((row) => row.status === "EXCEPTION").length,
    },
    {
      key: "IN_PROGRESS",
      icon: Clock,
      count: result.rows.filter((row) => row.status === "IN_PROGRESS").length,
    },
  ];
  return (
    <div className="space-y-section">
      <section aria-label={t("title")} className="@container space-y-3">
        <div className="grid gap-2 sm:gap-3 @min-[17rem]:grid-cols-2 lg:@min-[36rem]:grid-cols-4">
          {metrics.map((metric) => (
            <HrActionCard
              key={metric.key}
              icon={metric.icon}
              label={t(`metric.${metric.key}`)}
              value={metric.count}
              compactOnMobile
              selected={filter === metric.key}
              onClick={() => setFilter(metric.key)}
            />
          ))}
        </div>
        <p className="text-sm text-muted">
          {t("worked")}:{" "}
          <span className="font-semibold text-text tabular-nums">
            <Duration
              minutes={result.rows.reduce(
                (total, row) => total + row.workedMinutes,
                0,
              )}
            />
          </span>{" "}
          · {t("truthHint")}
        </p>
      </section>
      <p role="status" className="text-xs text-muted">
        {t("showing", { count: rows.length, total: result.rows.length })}
      </p>
      {rows.length === 0 && filter !== "ALL" ? (
        <EmptyState
          title={t("empty")}
          action={
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className="min-h-touch text-sm font-medium text-link focus-ring"
            >
              {t("clear")}
            </button>
          }
        />
      ) : (
        <HistoryTable result={result} rows={rows} />
      )}
    </div>
  );
}

/** A start–end pair; a single dash when neither side was recorded. */
function Interval({
  start,
  end,
  timezone,
  emphasis = false,
}: {
  readonly start: number | undefined;
  readonly end: number | undefined;
  readonly timezone: string;
  readonly emphasis?: boolean;
}) {
  if (start === undefined && end === undefined)
    return <span className="text-muted">—</span>;
  return (
    <span
      className={`tabular-nums ${emphasis ? "font-semibold text-link" : "text-text"}`}
    >
      <TimeText at={start} timeZone={timezone} empty="—" />
      {" – "}
      <TimeText at={end} timeZone={timezone} empty="—" />
    </span>
  );
}

const changed = (row: HistoryRow) =>
  row.effectiveStartAt !== row.originalStartAt ||
  row.effectiveEndAt !== row.originalEndAt;

function HistoryTable({
  result,
  rows,
}: {
  readonly result: RefValue<typeof hrRefs.history>;
  readonly rows: readonly HistoryRow[];
}) {
  const t = useTranslations("Hr.history");
  const locale = useLocale();
  if (!result.ok) return <HrInlineError code={result.code} />;
  if (rows.length === 0)
    return <EmptyState title={t("empty")} body={t("emptyHint")} />;
  const timezone = result.timezone;
  const dateLink = (row: HistoryRow) => (
    <Link
      href={hrDayPath(row.businessDate)}
      className="inline-flex min-h-touch items-center font-semibold text-link underline-offset-4 hover:underline"
    >
      {formatBusinessDate(row.businessDate, locale, {
        weekday: true,
        short: true,
      })}
    </Link>
  );
  return (
    <>
      <div className="hidden md:block">
        <TableScroller label={t("tableLabel")}>
          <Table scroll={false} className="min-w-[52rem]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("date")}</TableHead>
                <TableHead>{t("planned")}</TableHead>
                <TableHead>{t("original")}</TableHead>
                <TableHead>{t("effective")}</TableHead>
                <TableHead className="text-right">{t("worked")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>{t("request")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow
                  key={row.businessDate}
                  className={
                    row.plan.kind === "SCHEDULED" ? undefined : "bg-raised/50"
                  }
                >
                  <TableCell>{dateLink(row)}</TableCell>
                  <TableCell className="text-muted">
                    <PlanText plan={row.plan} />
                  </TableCell>
                  <TableCell>
                    <Interval
                      start={row.originalStartAt}
                      end={row.originalEndAt}
                      timezone={timezone}
                    />
                  </TableCell>
                  <TableCell>
                    <Interval
                      start={row.effectiveStartAt}
                      end={row.effectiveEndAt}
                      timezone={timezone}
                      emphasis={changed(row)}
                    />
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    <Duration minutes={row.workedMinutes} />
                  </TableCell>
                  <TableCell>
                    <DayStatusBadge
                      status={row.status}
                      issue={row.issue}
                      disposition={row.disposition}
                    />
                  </TableCell>
                  <TableCell>
                    {row.correction ? (
                      <CorrectionBadge status={row.correction.status} />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroller>
      </div>
      <ul className="space-y-2 md:hidden" aria-label={t("tableLabel")}>
        {rows.map((row) => (
          <li
            key={row.businessDate}
            className="rounded-xl border border-border bg-surface px-4 py-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              {dateLink(row)}
              <DayStatusBadge
                status={row.status}
                issue={row.issue}
                disposition={row.disposition}
              />
            </div>
            <p className="text-xs text-muted">
              <PlanText plan={row.plan} />
            </p>
            <dl className="mt-2 grid grid-cols-3 gap-2 pb-1 text-sm">
              <div className="min-w-0">
                <dt className="text-xs text-muted">{t("original")}</dt>
                <dd>
                  <Interval
                    start={row.originalStartAt}
                    end={row.originalEndAt}
                    timezone={timezone}
                  />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted">{t("effective")}</dt>
                <dd>
                  <Interval
                    start={row.effectiveStartAt}
                    end={row.effectiveEndAt}
                    timezone={timezone}
                    emphasis={changed(row)}
                  />
                </dd>
              </div>
              <div className="min-w-0 text-right">
                <dt className="text-xs text-muted">{t("worked")}</dt>
                <dd className="font-semibold tabular-nums">
                  <Duration minutes={row.workedMinutes} />
                </dd>
              </div>
            </dl>
            {row.correction ? (
              <div className="flex items-center gap-2 border-t border-border pt-2 pb-1 text-xs text-muted">
                {t("request")}
                <CorrectionBadge status={row.correction.status} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
