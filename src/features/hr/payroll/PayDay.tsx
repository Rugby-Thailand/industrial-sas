"use client";

import { CalendarCog } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { dayInPeriod } from "../periods/month";
import { monthEnd, shiftMonth, yearOf, type PayRun } from "./payRun";
import type { RunWork } from "./useRunWork";

/**
 * Sets the day a run pays. The settings give the usual one; a month that pays
 * on another day, or a first half, has its own.
 */
export function PayDayForm({
  payMonth,
  payDate,
  run,
  work,
  onDone,
}: {
  readonly payMonth: string;
  readonly payDate: string;
  /** Absent before anything was calculated: setting the day makes the run. */
  readonly run: PayRun | undefined;
  readonly work: RunWork;
  readonly onDone: () => void;
}) {
  const t = useTranslations("Hr.payRun.payDay");
  const locale = useLocale();
  const id = useId();
  const [day, setDay] = useState(payDate);
  const [wrong, setWrong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useDraftGuard(day !== payDate, () => setDay(payDate));
  // The field replaces the button that asked for it.
  useEffect(() => field.current?.focus(), []);
  const month = day.slice(0, 7);
  // Pay for chosen people may be long overdue; the server takes as much.
  const months = run && run.chosen !== null ? 24 : 2;
  const latest = shiftMonth(payMonth, months);
  const fits = month >= payMonth && month <= latest;
  const save = async () => {
    if (!fits) {
      setWrong(true);
      field.current?.focus();
      return;
    }
    if (day === payDate || (await work.payOn(run, day)).kind === "SAVED")
      onDone();
  };
  return (
    <form
      noValidate
      className="space-y-2 border-y border-border py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      data-testid="hr-pay-day-form"
    >
      <FormField
        id={id}
        label={t("label")}
        // Tax counts in the year somebody is paid, not the year they worked.
        {...(fits && day.slice(0, 4) !== payMonth.slice(0, 4)
          ? { hint: t("taxYear", { year: yearOf(day, locale) }) }
          : {})}
        {...(wrong && !fits ? { error: t("outside", { count: months }) } : {})}
      >
        {(props) => (
          <Input
            {...props}
            ref={field}
            type="date"
            className="max-w-48"
            value={day}
            min={`${payMonth}-01`}
            max={monthEnd(latest)}
            disabled={work.locked}
            onChange={(event) => setDay(event.target.value)}
          />
        )}
      </FormField>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={work.pending}
          onClick={onDone}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" pending={work.pending} disabled={work.locked}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

/** Opens the form, for whoever prepares pay while nobody has approved it. */
export function PayDayButton({
  work,
  onOpen,
}: {
  readonly work: RunWork;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("Hr.payRun.payDay");
  const canManage = useHrCan(PAYROLL_CODES.manage);
  if (!canManage) return null;
  return (
    <IconButton
      label={t("change")}
      disabled={work.locked}
      onClick={onOpen}
      data-testid="hr-pay-day-change"
    >
      <CalendarCog aria-hidden="true" />
    </IconButton>
  );
}

/** On a calculated run: the day it pays, for everybody who checks it. */
export function PayDay({
  run,
  work,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
}) {
  const t = useTranslations("Hr.payRun.payDay");
  const locale = useLocale();
  const [setting, setSetting] = useState(false);
  const open = run.status === "CALCULATED" && run.work === null;
  if (setting && open)
    return (
      <PayDayForm
        payMonth={run.payMonth}
        payDate={run.payDate}
        run={run}
        work={work}
        onDone={() => setSetting(false)}
      />
    );
  return (
    <div className="flex min-h-9 items-center gap-1" data-testid="hr-pay-day">
      <p className="text-sm leading-6 text-text">
        {t("on", { date: dayInPeriod(run.payDate, locale) })}
      </p>
      {open ? (
        <PayDayButton work={work} onOpen={() => setSetting(true)} />
      ) : null}
    </div>
  );
}
