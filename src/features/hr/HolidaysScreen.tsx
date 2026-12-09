"use client";

import { useHrQuery } from "@/hooks/useHrQuery";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useMutation } from "convex/react";
import { CalendarDays, Download, Pencil, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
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
import { useCompanyHolidayPermissions } from "./holidayPermissions";
import { HrGate, HrInlineError, useHrBack } from "./HrShared";
import { HrToolbar } from "./HrUi";
import { holidayCsv } from "./selfService";

export function HrHolidaysScreen() {
  const t = useTranslations("Hr.holidays");
  const back = useHrBack();
  const holidayPerms = useCompanyHolidayPermissions();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      {holidayPerms.canRead ? (
        <HolidaysContent />
      ) : (
        <HrGate code={HR_CODES.self}>
          <HolidaysContent />
        </HrGate>
      )}
    </>
  );
}

function HolidaysContent() {
  const t = useTranslations("Hr.holidays");
  const access = useHrAccess();
  const locale = useLocale();
  const yearOffset = locale === "th" ? 543 : 0;
  const currentYear = Number((access.today ?? "").slice(0, 4)) || 2026;
  const [year, setYear] = useState(String(currentYear + yearOffset));
  const valid =
    /^\d{4}$/.test(year) &&
    Number(year) - yearOffset >= 1900 &&
    Number(year) - yearOffset <= 2200;
  const outcome = useHrQuery(
    hrRefs.holidays,
    valid ? { year: Number(year) - yearOffset } : "skip",
  );
  const id = useId();
  return (
    <div className="space-y-group">
      <HrToolbar>
        <FormField id={id} label={t("year")}>
          {(field) => (
            <Input
              {...field}
              type="number"
              inputMode="numeric"
              min={1900 + yearOffset}
              max={2200 + yearOffset}
              value={year}
              onChange={(event) => setYear(event.target.value)}
              className="sm:w-32"
            />
          )}
        </FormField>
        <Button
          variant="outline"
          onClick={() => setYear(String(currentYear + yearOffset))}
        >
          {t("currentYear")}
        </Button>
      </HrToolbar>
      {valid ? (
        <OutcomeGate outcome={outcome}>
          {({ value }) => <HolidayList result={value} />}
        </OutcomeGate>
      ) : (
        <p role="alert" className="text-sm text-danger">
          {t("invalidYear")}
        </p>
      )}
    </div>
  );
}

function HolidayList({
  result,
}: {
  readonly result: RefValue<typeof hrRefs.holidays>;
}) {
  const t = useTranslations("Hr.holidays");
  const locale = useLocale();
  const access = useHrAccess();
  const formatRefusal = useRefusalFormatter();
  const { canCreate, canUpdate, canDelete } = useCompanyHolidayPermissions();
  const saveHoliday = useMutation(hrRefs.saveHoliday);
  const deleteHoliday = useMutation(hrRefs.deleteHoliday);
  const formId = useId();

  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    date?: string;
    name?: string;
  }>({});
  const [pending, setPending] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);

  if (!result.ok) return <HrInlineError code={result.code} />;
  const site = result.employee.site?.name ?? "—";
  const warehouseId = result.employee.site?.id ?? access.sites[0]?.id ?? "";

  const existingByDate = new Map(
    result.holidays.map((holiday) => [holiday.date, holiday]),
  );
  const matchedExisting = date ? existingByDate.get(date) : undefined;
  // E3.3: When a user holds Create without Update, existing holiday names are
  // strictly read-only and cannot be renamed over their date.
  const existingNameReadOnly = matchedExisting !== undefined && !canUpdate;
  const newDateBlocked =
    date !== "" && matchedExisting === undefined && !canCreate;
  const displayedName = existingNameReadOnly ? matchedExisting.name : name;

  const groups = new Map<string, typeof result.holidays>();
  for (const holiday of result.holidays) {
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

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || existingNameReadOnly || newDateBlocked) return;
    const nextErrors: { date?: string; name?: string } = {};
    if (date === "") nextErrors.date = t("dateRequired");
    if (displayedName.trim() === "") nextErrors.name = t("nameRequired");
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setPending(true);
    setWriteError(null);
    setSavedBanner(false);
    const requestId = `hol-${crypto.randomUUID()}`;
    const outcome = (await saveHoliday({
      requestId,
      warehouseId,
      date,
      name: displayedName.trim(),
    })) as
      | { ok: true; value?: { ok?: boolean; code?: string } }
      | {
          ok: false;
          denial?: { reason?: string; code?: string; requestId?: string };
          requestId?: string;
        };
    setPending(false);

    if (!outcome.ok) {
      setWriteError(
        formatRefusal({
          reason:
            outcome.denial?.reason ?? outcome.denial?.code ?? "NO_PERMISSION",
          requestId:
            outcome.denial?.requestId ?? outcome.requestId ?? requestId,
          actionLabel: matchedExisting
            ? t("editHoliday", { name: matchedExisting.name })
            : t("saveHoliday"),
          featureLabel: t("title"),
        }),
      );
      return;
    }
    if (outcome.value && outcome.value.ok === false) {
      setWriteError(
        formatRefusal({
          reason: outcome.value.code ?? "NO_PERMISSION",
          requestId,
          actionLabel: t("saveHoliday"),
          featureLabel: t("title"),
        }),
      );
      return;
    }
    setDate("");
    setName("");
    setSavedBanner(true);
  };

  const handleRemove = async (holiday: { id: string; name: string }) => {
    if (!canDelete || removingId !== null) return;
    setRemovingId(holiday.id);
    setWriteError(null);
    const requestId = `hol-del-${crypto.randomUUID()}`;
    const outcome = (await deleteHoliday({
      requestId,
      holidayId: holiday.id,
    })) as
      | { ok: true; value?: { ok?: boolean; code?: string } }
      | {
          ok: false;
          denial?: { reason?: string; code?: string; requestId?: string };
          requestId?: string;
        };
    setRemovingId(null);

    if (!outcome.ok) {
      setWriteError(
        formatRefusal({
          reason:
            outcome.denial?.reason ?? outcome.denial?.code ?? "NO_PERMISSION",
          requestId:
            outcome.denial?.requestId ?? outcome.requestId ?? requestId,
          actionLabel: t("removeHoliday", { name: holiday.name }),
          featureLabel: t("title"),
        }),
      );
      return;
    }
    if (outcome.value && outcome.value.ok === false) {
      setWriteError(
        formatRefusal({
          reason: outcome.value.code ?? "NO_PERMISSION",
          requestId,
          actionLabel: t("removeHoliday", { name: holiday.name }),
          featureLabel: t("title"),
        }),
      );
    }
  };

  return (
    <div className="space-y-group">
      {canCreate || canUpdate ? (
        <Panel className="space-y-4">
          <SectionHeader title={t("manageTitle")} />
          <form
            onSubmit={(event) => void handleSave(event)}
            noValidate
            className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
            data-testid="company-holidays-form"
          >
            <FormField
              id={`${formId}-date`}
              label={t("holidayDate")}
              required
              error={fieldErrors.date}
            >
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  disabled={pending}
                  value={date}
                  onChange={(event) => {
                    const nextDate = event.target.value;
                    setDate(nextDate);
                    setSavedBanner(false);
                    setWriteError(null);
                    const existing = existingByDate.get(nextDate);
                    if (existing) setName(existing.name);
                  }}
                />
              )}
            </FormField>
            <FormField
              id={`${formId}-name`}
              label={t("holidayName")}
              required
              error={fieldErrors.name}
              hint={
                existingNameReadOnly
                  ? t("existingReadOnlyHint")
                  : newDateBlocked
                    ? t("createRequiredHint")
                    : undefined
              }
            >
              {(field) => (
                <Input
                  {...field}
                  value={displayedName}
                  readOnly={existingNameReadOnly}
                  disabled={pending}
                  maxLength={120}
                  onChange={(event) => {
                    if (existingNameReadOnly) return;
                    setSavedBanner(false);
                    setWriteError(null);
                    setName(event.target.value);
                  }}
                />
              )}
            </FormField>
            <Button
              type="submit"
              className="sm:mt-6"
              disabled={pending || existingNameReadOnly || newDateBlocked}
              data-testid="company-holiday-save"
            >
              {pending ? t("savingHoliday") : t("saveHoliday")}
            </Button>
          </form>
          {savedBanner ? (
            <Notice tone="success" role="status" title={t("saved")} />
          ) : null}
          <ErrorNotice message={writeError} />
        </Panel>
      ) : writeError ? (
        <ErrorNotice message={writeError} />
      ) : null}

      <SectionHeader
        title={t("site", { site })}
        description={t("count", { count: result.holidays.length })}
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
      {result.holidays.length === 0 ? (
        <EmptyState
          icon={<CalendarDays />}
          title={t("empty")}
          body={t("emptyHint")}
        />
      ) : (
        [...groups].map(([month, holidays]) => (
          <Panel key={month} className="space-y-section">
            <SectionHeader
              title={formatBusinessDate(`${month}-01`, locale, {
                monthOnly: true,
              })}
            />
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
                  <div className="flex items-center gap-2">
                    {result.nextHoliday?.id === holiday.id ? (
                      <StatusBadge tone="accent" label={t("next")} />
                    ) : null}
                    {canUpdate ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("editHoliday", { name: holiday.name })}
                        onClick={() => {
                          setDate(holiday.date);
                          setName(holiday.name);
                          setWriteError(null);
                          setSavedBanner(false);
                        }}
                      >
                        <Pencil aria-hidden="true" className="size-4" />
                      </Button>
                    ) : null}
                    {canDelete ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={removingId === holiday.id}
                        aria-label={t("removeHoliday", { name: holiday.name })}
                        onClick={() => void handleRemove(holiday)}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        ))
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
