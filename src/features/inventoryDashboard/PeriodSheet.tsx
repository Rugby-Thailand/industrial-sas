"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";
import { FilterDateField } from "@/components/system/FilterDateField";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import {
  MAX_PERIOD_DAYS,
  isDashboardDate,
  periodBounds,
  periodContaining,
  type DashboardPeriodMode,
} from "../../../convex/model/dashboard/period";
import {
  addDays,
  inclusiveDayCount,
  isIsoDate,
} from "../../../convex/model/hr/calendar";
import { OptionButton } from "./FilterSheet";
import { formatDateRange, type DashboardPeriod } from "./period";

const MODES: readonly DashboardPeriodMode[] = ["month", "cycle", "custom"];
const FIRST_YEAR = 2000;
const FIRST_DATE = "2000-01-01";
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

function MonthGrid({
  mode,
  current,
  today,
  cutoffDay,
  onPick,
}: {
  readonly mode: "month" | "cycle";
  readonly current: DashboardPeriod;
  readonly today: string;
  readonly cutoffDay: number;
  readonly onPick: (period: DashboardPeriod) => void;
}) {
  const t = useTranslations("InventoryDashboard.period");
  const locale = useLocale();
  // Late in December the ongoing cut-off cycle already belongs to next year.
  const latest = periodContaining(mode, today, cutoffDay);
  const lastYear = latest.mode === "custom" ? 0 : latest.year;
  const [year, setYear] = useState(
    current.mode === "custom" ? lastYear : current.year,
  );
  const yearLabel = new Intl.DateTimeFormat(
    locale === "th" ? "th-TH" : "en-GB",
    { year: "numeric", timeZone: "UTC" },
  ).format(new Date(Date.UTC(year, 0, 1)));
  const monthName = new Intl.DateTimeFormat(
    locale === "th" ? "th-TH" : "en-GB",
    { month: "short", timeZone: "UTC" },
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <IconButton
          label={t("previousYear")}
          disabled={year <= FIRST_YEAR}
          onClick={() => setYear(year - 1)}
        >
          <ChevronLeft aria-hidden />
        </IconButton>
        <b className="text-base text-text" aria-live="polite">
          {yearLabel}
        </b>
        <IconButton
          label={t("nextYear")}
          disabled={year >= lastYear}
          onClick={() => setYear(year + 1)}
        >
          <ChevronRight aria-hidden />
        </IconButton>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {MONTHS.map((month) => {
          const period: DashboardPeriod = { mode, year, month };
          const bounds = periodBounds(period, cutoffDay);
          const future = !bounds || bounds.from > today;
          const selected =
            current.mode === mode &&
            current.year === year &&
            current.month === month;
          return (
            <button
              key={month}
              type="button"
              aria-pressed={selected}
              disabled={future}
              onClick={() => onPick(period)}
              className={
                selected
                  ? "grid min-h-12 justify-items-center gap-0.5 rounded-lg border border-link bg-selected px-1 py-2 text-link"
                  : "grid min-h-12 justify-items-center gap-0.5 rounded-lg border border-border bg-surface px-1 py-2 text-text hover:bg-raised disabled:opacity-40"
              }
            >
              <b className="text-sm">
                {monthName.format(Date.UTC(year, month - 1, 1))}
              </b>
              {mode === "cycle" && bounds ? (
                // Full strength on the selected month: link ink on the light
                // selected fill needs it to stay above 4.5:1.
                <small
                  className={
                    selected ? "text-[11px]" : "text-[11px] opacity-80"
                  }
                >
                  {formatDateRange(bounds.from, bounds.to, locale, today)}
                </small>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CustomRange({
  current,
  today,
  onApply,
}: {
  readonly current: DashboardPeriod;
  readonly today: string;
  readonly onApply: (period: DashboardPeriod) => void;
}) {
  const t = useTranslations("InventoryDashboard.period");
  const id = useId();
  const [from, setFrom] = useState(
    current.mode === "custom" ? current.from : addDays(today, -13),
  );
  const [to, setTo] = useState(current.mode === "custom" ? current.to : today);
  const valid = isDashboardDate(from) && isDashboardDate(to);
  const days = valid ? inclusiveDayCount(from, to) : 0;
  const problem = !valid
    ? isIsoDate(from) && isIsoDate(to)
      ? t("outOfRange")
      : t("chooseDates")
    : from > to
      ? t("fromAfterTo")
      : to > today
        ? t("toInFuture")
        : days > MAX_PERIOD_DAYS
          ? t("tooLong", { max: MAX_PERIOD_DAYS })
          : null;
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (problem === null) onApply({ mode: "custom", from, to });
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <FilterDateField
          id={`${id}-from`}
          label={t("from")}
          value={from}
          onChange={setFrom}
          min={FIRST_DATE}
          max={today}
          rangeStart={from}
          rangeEnd={to}
        />
        <FilterDateField
          id={`${id}-to`}
          label={t("to")}
          value={to}
          onChange={setTo}
          min={FIRST_DATE}
          max={today}
          rangeStart={from}
          rangeEnd={to}
        />
      </div>
      <p
        id={`${id}-info`}
        role="status"
        className={problem ? "text-sm text-danger" : "text-sm text-muted"}
      >
        {problem ?? t("days", { days })}
      </p>
      <div className="flex justify-end gap-2">
        <SheetClose asChild>
          <Button type="button" variant="outline">
            {t("cancel")}
          </Button>
        </SheetClose>
        <Button type="submit" disabled={problem !== null}>
          {t("apply")}
        </Button>
      </div>
    </form>
  );
}

export function PeriodSheet({
  open,
  onOpenChange,
  trigger,
  current,
  today,
  cutoffDay,
  onApply,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger: ReactNode;
  readonly current: DashboardPeriod;
  readonly today: string;
  readonly cutoffDay: number;
  readonly onApply: (period: DashboardPeriod) => void;
}) {
  const t = useTranslations("InventoryDashboard.period");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const [mode, setMode] = useState<DashboardPeriodMode>(current.mode);
  const pick = (period: DashboardPeriod) =>
    completion.current?.complete(() => onApply(period));
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setMode(current.mode);
        onOpenChange(next);
      }}
      completionRef={completion}
    >
      {trigger}
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("close")}
        aria-describedby={undefined}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("title")}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div
            role="group"
            aria-label={t("mode")}
            className="grid grid-cols-3 gap-1.5"
          >
            {MODES.map((option) => (
              <OptionButton
                key={option}
                pressed={mode === option}
                onClick={() => setMode(option)}
              >
                {t(`modes.${option}`)}
              </OptionButton>
            ))}
          </div>
          {mode === "custom" ? (
            <CustomRange current={current} today={today} onApply={pick} />
          ) : (
            <>
              <MonthGrid
                key={mode}
                mode={mode}
                current={current}
                today={today}
                cutoffDay={cutoffDay}
                onPick={pick}
              />
              {mode === "cycle" ? (
                <p className="text-xs text-muted">
                  {t("cutoff", { day: cutoffDay })}
                </p>
              ) : null}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
