"use client";

import { useMutation } from "convex/react";
import { Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import {
  useDraftGuard,
  usePendingGuard,
} from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { SETTINGS_LIST_DEFAULTS } from "@/lib/hrSettingsSections";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";

import { formatBusinessDate } from "../format";
import { useHrListCriteria } from "../HrListCriteria";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError, WriteFeedback } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

/** The days nobody works, per workplace. */
export function HolidaysSettings() {
  const t = useTranslations("Hr.settings");
  const access = useHrAccess();
  const id = useId();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    SETTINGS_LIST_DEFAULTS,
    "settings",
  );
  // With a complete site list an unknown site falls back to the first one;
  // beyond the preloaded list the URL's site is used and the server
  // authorizes it (an unavailable site is refused visibly).
  const site =
    access.sites.some((option) => option.id === criteria.hsite) ||
    (access.sitesComplete === false && criteria.hsite !== "")
      ? criteria.hsite
      : (access.sites[0]?.id ?? "");
  const setSite = (next: string) =>
    setCriteria({ hsite: next === access.sites[0]?.id ? "" : next, hyear: "" });
  return (
    <section
      id={FOCUS_TARGET_IDS.holidays}
      aria-label={t("holidays")}
      className="max-w-3xl space-y-4"
    >
      {access.sites.length === 0 ? (
        <Notice tone="warning" title={t("noSites")} />
      ) : (
        <>
          <div className="grid gap-2 sm:max-w-sm">
            <Label htmlFor={`${id}-site`}>{t("site")}</Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="settings-holidays"
              value={site}
              // Another site remounts the holiday form; an unsent holiday
              // asks first instead of disappearing.
              onChange={(next) => guardedNavigate(() => setSite(next))}
              placeholder={t("site")}
              emptyLabel={t("noSites")}
            />
          </div>
          {site === "" ? null : (
            <SiteHolidays
              key={site}
              warehouseId={site}
              year={criteria.hyear}
              entry={entry}
              onYear={(hyear) => setCriteria({ hyear }, true)}
            />
          )}
        </>
      )}
    </section>
  );
}

function SiteHolidays({
  warehouseId,
  year,
  entry,
  onYear,
}: {
  readonly warehouseId: string;
  readonly year: string;
  readonly entry: string | null;
  readonly onYear: (year: string) => void;
}) {
  const t = useTranslations("Hr.settings");
  const form = useTranslations("Hr.form");
  const holidaysT = useTranslations("Hr.holidays");
  const canCreate = useCan("companyHolidays", "create");
  const canUpdate = useCan("companyHolidays", "update");
  const canDelete = useCan("companyHolidays", "delete");
  const locale = useLocale();
  const id = useId();
  // Years are entered as shown in the locale (Buddhist era in Thai).
  const yearOffset = locale === "th" ? 543 : 0;
  const yearValid =
    year === "" ||
    (/^\d{4}$/.test(year) &&
      Number(year) - yearOffset >= 1900 &&
      Number(year) - yearOffset <= 2200);
  const { view, paging } = useHrPagedQuery(
    hrRefs.holidaysPage,
    yearValid
      ? {
          warehouseId,
          ...(year === "" ? {} : { year: Number(year) - yearOffset }),
        }
      : "skip",
    "settings-holidays",
    entry,
  );
  const save = useMutation(hrRefs.saveHoliday);
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [errors, setErrors] = useState<{ date?: string; name?: string }>({});
  const adding = useHrWrite(`holiday:${warehouseId}`);
  useDraftGuard(
    adding.state.kind !== "SAVED" && (date !== "" || name.trim() !== ""),
    () => {
      setDate("");
      setName("");
      setErrors({});
    },
    adding.pending,
  );

  const visibleHolidays = view.kind === "ready" ? view.rows : [];
  const existingHolidayMatch = date
    ? visibleHolidays.find((item) => item.date === date)
    : undefined;
  const existingNameReadOnly = existingHolidayMatch !== undefined && !canUpdate;
  const newDateBlocked =
    date !== "" && existingHolidayMatch === undefined && !canCreate;
  const displayedName = existingNameReadOnly ? existingHolidayMatch.name : name;

  const add = async () => {
    if (existingNameReadOnly || newDateBlocked) return;
    const next: { date?: string; name?: string } = {};
    if (date === "") next.date = t("dateRequired");
    if (displayedName.trim() === "") next.name = t("nameRequired");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    cleared(
      await adding.submit((requestId) =>
        save({ requestId, warehouseId, date, name: displayedName.trim() }),
      ),
    );
  };
  const cleared = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      setDate("");
      setName("");
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void add();
  };
  // Typing after a save starts the next holiday: the finished write no
  // longer speaks for it, so the new text is guarded as unsent.
  const startNext = () => {
    if (adding.state.kind === "SAVED") adding.reset();
  };

  return (
    <div className="space-y-4">
      {canCreate || canUpdate ? (
        <form
          onSubmit={onSubmit}
          noValidate
          className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
        >
          <FormField
            id={`${id}-date`}
            label={t("holidayDate")}
            required
            error={errors.date}
          >
            {(field) => (
              <Input
                {...field}
                type="date"
                disabled={adding.locked}
                value={date}
                onChange={(e) => {
                  startNext();
                  setDate(e.target.value);
                }}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-name`}
            label={t("holidayName")}
            required
            error={errors.name}
            hint={
              existingNameReadOnly
                ? holidaysT("existingReadOnlyHint")
                : newDateBlocked
                  ? holidaysT("createRequiredHint")
                  : undefined
            }
          >
            {(field) => (
              <Input
                {...field}
                value={displayedName}
                readOnly={existingNameReadOnly}
                disabled={adding.locked}
                maxLength={120}
                onChange={(e) => {
                  if (existingNameReadOnly) return;
                  startNext();
                  setName(e.target.value);
                }}
              />
            )}
          </FormField>
          <Button
            type="submit"
            className="sm:mt-6"
            disabled={adding.locked || existingNameReadOnly || newDateBlocked}
            data-testid="hr-holiday-add"
          >
            {adding.pending ? form("submitting") : t("addHoliday")}
          </Button>
        </form>
      ) : null}
      <WriteFeedback
        state={adding.state}
        onRetry={() => void adding.retry().then(cleared)}
      />
      <div className="space-y-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-end gap-3">
          <FormField
            id={`${id}-year`}
            label={t("holidayYear")}
            hint={t("holidayYearHint")}
            error={yearValid ? undefined : t("holidayYearInvalid")}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={1900 + yearOffset}
                max={2200 + yearOffset}
                value={year}
                onChange={(event) => onYear(event.target.value)}
                className="sm:w-32"
              />
            )}
          </FormField>
          {year === "" ? null : (
            <Button type="button" variant="ghost" onClick={() => onYear("")}>
              {t("allYears")}
            </Button>
          )}
        </div>
        {yearValid ? (
          <>
            <HrPagedState
              view={view}
              refused={(code) => <HrInlineError code={code} />}
            >
              {(_value, items) =>
                items.length === 0 ? (
                  <p className="text-sm text-muted">
                    {t(year === "" ? "noHolidays" : "noHolidaysInYear")}
                  </p>
                ) : (
                  <RowList flush>
                    {items.map((holiday) => (
                      <HolidayRow
                        key={holiday.id}
                        holiday={holiday}
                        canDelete={canDelete}
                      />
                    ))}
                  </RowList>
                )
              }
            </HrPagedState>
            <CursorPagination {...paging} label={t("holidayPagination")} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function HolidayRow({
  holiday,
  canDelete = true,
}: {
  readonly holiday: { id: string; date: string; name: string };
  readonly canDelete?: boolean;
}) {
  const t = useTranslations("Hr.settings");
  const locale = useLocale();
  const remove = useMutation(hrRefs.deleteHoliday);
  const removing = useHrWrite(`holiday:delete:${holiday.id}`);
  usePendingGuard(removing.pending);
  const send = () =>
    void removing.submit((requestId) =>
      remove({ requestId, holidayId: holiday.id }),
    );
  return (
    <ListRow
      title={formatBusinessDate(holiday.date, locale, {
        weekday: true,
        short: true,
      })}
      facts={holiday.name}
      actions={
        canDelete ? (
          <IconButton
            variant="ghost"
            disabled={removing.locked}
            label={t("removeHoliday", { name: holiday.name })}
            onClick={send}
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        ) : undefined
      }
      footer={
        <WriteFeedback
          state={removing.state}
          onRetry={() => void removing.retry()}
        />
      }
    />
  );
}
