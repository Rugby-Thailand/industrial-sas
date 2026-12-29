"use client";

import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";
import { useCan } from "@/hooks/useCan";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { downloadCsv } from "@/lib/csv";
import { dateFormat, intlLocale } from "@/lib/dateFormat";
import { SETTINGS_LIST_DEFAULTS } from "@/lib/hrSettingsSections";
import { FOCUS_TARGET_IDS, HR_CODES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import {
  FIRST_HOLIDAY_YEAR,
  holidayYearFits,
  LAST_HOLIDAY_YEAR,
  LEAST_HOLIDAYS,
} from "../../../../convex/model/hr/thaiHolidays";
import { formatBusinessDate } from "../format";
import { useHrListCriteria } from "../HrListCriteria";
import { HrGate, HrInlineError } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { shortMonth } from "../parts/months";
import { holidayCsv } from "../selfService";
import type { HrWriteState } from "../useHrWrite";
import { HolidayFeedback } from "./HolidayFeedback";
import { HolidayForm } from "./HolidayForm";
import { MakeYear, type YearUndo } from "./MakeYear";
import { useHolidayWrite } from "./useHolidayWrite";
import { nameIn, type Holiday } from "./yearList";
import { YearPicture } from "./YearPicture";

type Answer =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: false; readonly code: string }
        | {
            readonly ok: true;
            readonly items?: readonly Holiday[];
            /** Dates in a year no page can show; HR takes them away. */
            readonly outside?: readonly Holiday[];
            readonly holidays?: readonly Holiday[];
            readonly employee?: {
              readonly site: { readonly name: string } | null;
            };
          };
    };

/** A year of one workplace, or without one of the reader's own. */
function useYear(siteId: string | null, year: number | null): Answer {
  const own = useHrQuery(
    hrRefs.holidays,
    siteId === null && year !== null ? { year } : "skip",
  );
  const chosen = useQuery(
    hrRefs.siteHolidays,
    siteId !== null && year !== null ? { warehouseId: siteId, year } : "skip",
  );
  return (siteId === null ? own : chosen) as Answer;
}
const holidaysOf = (answer: Answer): readonly Holiday[] | undefined =>
  answer?.ok && answer.value.ok
    ? (answer.value.items ?? answer.value.holidays ?? [])
    : undefined;

const yearOf = (date: string) => Number(date.slice(0, 4));

/**
 * The holidays of a year. Everybody reads those of their own workplace; HR
 * chooses the workplace, sets single dates and makes a whole year.
 */
export function HolidayCalendar({ surface }: { readonly surface: string }) {
  const t = useTranslations("Hr.holidayYear");
  const grants = useEffectiveGrants();
  const access = useHrAccess();
  const canRead = useCan("companyHolidays", "read");
  const [criteria, setCriteria] = useHrListCriteria(
    SETTINGS_LIST_DEFAULTS,
    surface,
  );
  const [fallback] = useState(() => new Date().toISOString().slice(0, 10));
  if (access.status === "LOADING" || (grants !== null && !grants.ready))
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  const today = access.today ?? fallback;
  const thisYear = Number(today.slice(0, 4));
  const asked = Number(criteria.hyear);
  const year = holidayYearFits(asked) ? asked : thisYear;
  const place = {
    today,
    year,
    onYear: (next: number) =>
      setCriteria({ hyear: next === thisYear ? "" : String(next) }),
  };
  if (!canRead)
    return (
      <HrGate code={HR_CODES.self}>
        <Year key={year} {...place} siteId={null} onSite={null} />
      </HrGate>
    );
  // With a complete site list an unknown site falls back to the first one;
  // beyond the preloaded list the URL's site is used and the server
  // authorizes it (an unavailable site is refused visibly).
  const first = access.sites[0]?.id ?? "";
  const siteId =
    access.sites.some((site) => site.id === criteria.hsite) ||
    (access.sitesComplete === false && criteria.hsite !== "")
      ? criteria.hsite
      : first;
  return siteId === "" ? (
    <Notice tone="warning" title={t("noSites")} />
  ) : (
    <Year
      key={`${siteId} ${year}`}
      {...place}
      siteId={siteId}
      onSite={(next) => setCriteria({ hsite: next === first ? "" : next })}
    />
  );
}

type Note =
  | { readonly kind: "REMOVED"; readonly holiday: Holiday }
  | { readonly kind: "YEAR"; readonly undo: YearUndo | null }
  | { readonly kind: "UNDONE" };

function Year({
  siteId,
  year,
  today,
  onYear,
  onSite,
}: {
  readonly siteId: string | null;
  readonly year: number;
  readonly today: string;
  readonly onYear: (year: number) => void;
  readonly onSite: ((siteId: string) => void) | null;
}) {
  const t = useTranslations("Hr.holidayYear");
  const locale = useLocale();
  const id = useId();
  const access = useHrAccess();
  const manages = siteId !== null;
  const canCreate = useCan("companyHolidays", "create") && manages;
  const canUpdate = useCan("companyHolidays", "update") && manages;
  const canDelete = useCan("companyHolidays", "delete") && manages;

  const thisYear = Number(today.slice(0, 4));
  const outcome = useYear(siteId, year);
  const holidays = holidaysOf(outcome);
  const coming =
    year === thisYear
      ? holidays?.find((holiday) => holiday.date >= today)
      : undefined;
  // The next holiday may be in January.
  const over =
    year === thisYear && holidays !== undefined && coming === undefined;
  const later = holidaysOf(useYear(siteId, over ? year + 1 : null));
  const next = coming ?? later?.[0];

  // The list of a year starts from the year before it.
  const lastAnswer = useYear(siteId, canCreate ? year - 1 : null);
  const last = holidaysOf(lastAnswer);
  const making = useWorkflowStep(
    "holidayYear",
    `hr-holiday-year:${siteId}:${year}`,
    canCreate && holidays !== undefined && last !== undefined,
  );

  const [editing, setEditing] = useState<string | null>(null);
  const form = useBackDisclosure(editing !== null, (open) => {
    if (!open) setEditing(null);
  });
  const [note, setNote] = useState<Note | null>(null);
  const removing = useHolidayWrite(`holiday:delete:${siteId}`);
  const undoing = useHolidayWrite(`holiday-year:undo:${siteId}`);
  const restoring = useHolidayWrite(`holiday:undo:${siteId}`);
  const busy = removing.locked || undoing.locked || restoring.locked;
  usePendingGuard(removing.pending || undoing.pending || restoring.pending);
  const remove = useMutation(hrRefs.deleteHoliday);
  const restore = useMutation(hrRefs.saveHoliday);
  const saveYear = useMutation(hrRefs.saveHolidayYear);
  const [removed, setRemoved] = useState<Holiday | null>(null);

  const quiet = () => {
    setNote(null);
    for (const write of [removing, undoing, restoring])
      if (!write.locked) write.reset();
  };
  /** Close the open form first; what is typed in it asks before it is lost. */
  const leave = (action: () => void) => {
    const go = () => {
      quiet();
      action();
    };
    if (editing === null) go();
    else form.complete(go);
  };

  const afterRemove = (state: HrWriteState<unknown>, holiday: Holiday) => {
    if (state.kind === "SAVED") setNote({ kind: "REMOVED", holiday });
  };
  const removeOne = async (holiday: Holiday) => {
    setRemoved(holiday);
    afterRemove(
      await removing.submit(
        t("remove", { name: nameIn(locale, holiday) }),
        (requestId) => remove({ requestId, holidayId: holiday.id }),
      ),
      holiday,
    );
  };
  const undone = (state: HrWriteState<unknown>) => {
    if (state.kind === "SAVED") setNote({ kind: "UNDONE" });
  };
  const undo = async () => {
    if (note?.kind === "REMOVED" && siteId !== null) {
      const { date, name, nameEn, type } = note.holiday;
      const { workBasisPoints, overtimeBasisPoints } = note.holiday;
      undone(
        await restoring.submit(t("undo"), (requestId) =>
          restore({
            requestId,
            warehouseId: siteId,
            date,
            name,
            nameEn: nameEn ?? "",
            restore: {
              ...(type == null ? {} : { type }),
              ...(workBasisPoints == null ? {} : { workBasisPoints }),
              ...(overtimeBasisPoints == null ? {} : { overtimeBasisPoints }),
            },
          }),
        ),
      );
    } else if (note?.kind === "YEAR" && note.undo !== null) {
      const { undo: back } = note;
      undone(
        await undoing.submit(t("undo"), (requestId) =>
          saveYear({ requestId, ...back } as never),
        ),
      );
    }
  };
  const canUndo =
    (note?.kind === "REMOVED" &&
      canCreate &&
      holidayYearFits(yearOf(note.holiday.date))) ||
    (note?.kind === "YEAR" && note.undo !== null);

  const shownYear = locale === "th" ? year + 543 : year;
  if (
    making.active &&
    siteId !== null &&
    holidays !== undefined &&
    last !== undefined
  )
    return (
      <MakeYear
        year={year}
        shownYear={shownYear}
        siteId={siteId}
        saved={holidays}
        last={last}
        onBack={making.back}
        onSaved={(back) =>
          making.complete(() => {
            quiet();
            setNote({ kind: "YEAR", undo: back });
          })
        }
      />
    );

  const siteName =
    outcome?.ok && outcome.value.ok && outcome.value.employee !== undefined
      ? (outcome.value.employee.site?.name ?? "—")
      : (access.sites.find((site) => site.id === siteId)?.name ?? "");
  const few = canCreate && (holidays?.length ?? 0) < LEAST_HOLIDAYS;
  const setYearButton = (label: string) => (
    <Button
      type="button"
      disabled={last === undefined || busy}
      onClick={() => leave(making.enter)}
    >
      <ListChecks aria-hidden="true" />
      {label}
    </Button>
  );

  return (
    <section
      id={FOCUS_TARGET_IDS.holidays}
      aria-label={t("title")}
      className="max-w-5xl space-y-5"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center">
          <IconButton
            label={t("previousYear")}
            className="-ml-2"
            disabled={year <= FIRST_HOLIDAY_YEAR}
            onClick={() => leave(() => onYear(year - 1))}
          >
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          <div className="min-w-14 text-center tabular-nums">
            <h2 className="text-lg leading-6 font-semibold">{shownYear}</h2>
            {holidays === undefined || holidays.length === 0 ? null : (
              <p className="text-xs leading-4 text-muted">
                {few
                  ? t("countOf", {
                      count: holidays.length,
                      least: LEAST_HOLIDAYS,
                    })
                  : t("count", { count: holidays.length })}
              </p>
            )}
          </div>
          <IconButton
            label={t("nextYear")}
            disabled={year >= LAST_HOLIDAY_YEAR}
            onClick={() => leave(() => onYear(year + 1))}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
        </div>
        {holidays === undefined ? null : (
          <div className="ml-auto flex items-center gap-1">
            {canCreate ? (
              <IconButton
                label={t("setYear", { year: shownYear })}
                disabled={last === undefined || busy}
                onClick={() => leave(making.enter)}
              >
                <ListChecks aria-hidden="true" />
              </IconButton>
            ) : null}
            {canCreate || canUpdate ? (
              <IconButton
                label={t("add")}
                disabled={editing === "NEW" || busy}
                onClick={() => leave(() => setEditing("NEW"))}
              >
                <Plus aria-hidden="true" />
              </IconButton>
            ) : null}
            <IconButton
              label={t("download")}
              disabled={holidays.length === 0}
              onClick={() =>
                downloadCsv(
                  `holidays-${year}.csv`,
                  holidayCsv(
                    [t("date"), t("name"), t("site")],
                    siteName,
                    holidays,
                  ),
                )
              }
            >
              <Download aria-hidden="true" />
            </IconButton>
          </div>
        )}
        {onSite !== null &&
        siteId !== null &&
        (access.sites.length > 1 || access.sitesComplete === false) ? (
          <div className="w-full sm:order-first sm:w-56">
            <Label htmlFor={`${id}-site`} className="sr-only">
              {t("site")}
            </Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="holidays"
              value={siteId}
              onChange={(chosen) => leave(() => onSite(chosen))}
              placeholder={t("site")}
              emptyLabel={t("noSites")}
              disabled={busy}
            />
          </div>
        ) : null}
      </div>

      {note === null ? null : (
        <div
          role="status"
          className="flex min-h-button flex-wrap items-center gap-x-3 text-sm"
        >
          <span className="font-semibold text-success">
            {note.kind === "REMOVED"
              ? t("removed", { name: nameIn(locale, note.holiday) })
              : t(note.kind === "YEAR" ? "saved" : "undone")}
          </span>
          {canUndo ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => void undo()}
            >
              {t("undo")}
            </Button>
          ) : null}
        </div>
      )}
      <HolidayFeedback
        write={removing}
        onSettled={(state) => {
          if (removed !== null) afterRemove(state, removed);
        }}
      />
      <HolidayFeedback write={undoing} onSettled={undone} />
      <HolidayFeedback write={restoring} onSettled={undone} />

      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          !value.ok ? (
            <HrInlineError code={value.code} />
          ) : (
            <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-12">
              <div className="min-w-0 space-y-5">
                {value.outside === undefined ? null : (
                  <WrongYears
                    holidays={value.outside}
                    onRemove={
                      canDelete
                        ? (holiday) => leave(() => void removeOne(holiday))
                        : undefined
                    }
                    disabled={busy}
                  />
                )}
                {next === undefined ? null : (
                  <NextHoliday holiday={next} today={today} locale={locale} />
                )}
                {over && holidays.length > 0 && later?.length === 0 ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-muted">
                      {t("notSet", { year: shownYear + 1 })}
                    </p>
                    {canCreate ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => leave(() => onYear(year + 1))}
                      >
                        {t("goTo", { year: shownYear + 1 })}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {editing === "NEW" && siteId !== null ? (
                  <HolidayForm
                    siteId={siteId}
                    holidays={holidays ?? []}
                    year={year}
                    // A date of another year shows where it went.
                    onLeave={(date) =>
                      form.complete(() => onYear(yearOf(date)))
                    }
                    onClose={() => leave(() => setEditing(null))}
                  />
                ) : null}
                {holidays?.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<CalendarDays />}
                    title={t("notSet", { year: shownYear })}
                    {...(canCreate
                      ? {
                          action: setYearButton(
                            t("setYear", { year: shownYear }),
                          ),
                        }
                      : {})}
                  />
                ) : (
                  <Months
                    holidays={holidays ?? []}
                    today={today}
                    nextId={coming?.id}
                    renderRow={(holiday) =>
                      editing === holiday.id && siteId !== null ? (
                        <HolidayForm
                          siteId={siteId}
                          holiday={holiday}
                          holidays={holidays ?? []}
                          year={year}
                          onLeave={() => leave(() => setEditing(null))}
                          onClose={() => leave(() => setEditing(null))}
                        />
                      ) : null
                    }
                    actions={(holiday) => (
                      <>
                        {canUpdate ? (
                          <IconButton
                            label={t("rename", {
                              name: nameIn(locale, holiday),
                            })}
                            disabled={busy}
                            onClick={() => leave(() => setEditing(holiday.id))}
                          >
                            <Pencil aria-hidden="true" />
                          </IconButton>
                        ) : null}
                        {canDelete ? (
                          <IconButton
                            label={t("remove", {
                              name: nameIn(locale, holiday),
                            })}
                            disabled={busy}
                            onClick={() => leave(() => void removeOne(holiday))}
                          >
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        ) : null}
                      </>
                    )}
                  />
                )}
              </div>
              <YearPicture
                year={year}
                today={today}
                locale={locale}
                dates={new Set(holidays?.map((holiday) => holiday.date))}
                className="hidden content-start self-start lg:grid"
              />
            </div>
          )
        }
      </OutcomeGate>
    </section>
  );
}

/** Dates saved with a year such as 2570: on no page of a year. */
function WrongYears({
  holidays,
  onRemove,
  disabled,
}: {
  readonly holidays: readonly Holiday[];
  readonly onRemove: ((holiday: Holiday) => void) | undefined;
  readonly disabled: boolean;
}) {
  const t = useTranslations("Hr.holidayYear");
  const locale = useLocale();
  return (
    <Notice tone="warning" title={t("wrongYear")}>
      <ul>
        {holidays.map((holiday) => (
          <li
            key={holiday.id}
            className="flex min-h-9 items-center gap-3 text-sm leading-5"
          >
            {/* The year as it was typed, not turned into another calendar. */}
            <time dateTime={holiday.date} className="shrink-0 tabular-nums">
              {Number(holiday.date.slice(8))}{" "}
              {shortMonth(`2000-${holiday.date.slice(5, 7)}`, locale)}{" "}
              {holiday.date.slice(0, 4)}
            </time>
            <span className="min-w-0 flex-1 wrap-anywhere">
              {nameIn(locale, holiday)}
            </span>
            {onRemove === undefined ? null : (
              <IconButton
                label={t("remove", { name: nameIn(locale, holiday) })}
                disabled={disabled}
                onClick={() => onRemove(holiday)}
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

function NextHoliday({
  holiday,
  today,
  locale,
}: {
  readonly holiday: Holiday;
  readonly today: string;
  readonly locale: string;
}) {
  const t = useTranslations("Hr.holidayYear");
  const days = inclusiveDayCount(today, holiday.date) - 1;
  return (
    <div
      role="group"
      aria-label={t("next")}
      className="flex items-center gap-4"
    >
      <span
        aria-hidden="true"
        className="grid w-12 shrink-0 text-center text-link"
      >
        <span className="text-3xl leading-8 font-semibold tabular-nums">
          {Number(holiday.date.slice(8))}
        </span>
        <span className="text-xs leading-4 font-medium">
          {shortMonth(holiday.date.slice(0, 7), locale)}
        </span>
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-6 font-semibold wrap-anywhere">
          {nameIn(locale, holiday)}
        </p>
        <p className="text-sm text-muted">
          <time dateTime={holiday.date}>
            {formatBusinessDate(holiday.date, locale, { weekday: true })}
          </time>
          {" · "}
          <span className="font-medium whitespace-nowrap text-text">
            {t("in", { days })}
          </span>
        </p>
      </div>
    </div>
  );
}

const weekdayOf = (date: string, locale: string) =>
  dateFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

function Months({
  holidays,
  today,
  nextId,
  actions,
  renderRow,
}: {
  readonly holidays: readonly Holiday[];
  readonly today: string;
  readonly nextId: string | undefined;
  readonly actions: (holiday: Holiday) => ReactNode;
  /** The form that stands in a row's place, if it is open. */
  readonly renderRow: (holiday: Holiday) => ReactNode;
}) {
  const locale = useLocale();
  const months = new Map<string, Holiday[]>();
  for (const holiday of holidays) {
    const month = holiday.date.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), holiday]);
  }
  return (
    <div className="divide-y divide-border">
      {[...months].map(([month, rows]) => (
        <section
          key={month}
          aria-label={formatBusinessDate(`${month}-01`, locale, {
            monthOnly: true,
          })}
          className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-baseline gap-x-2 py-1"
        >
          <h3
            aria-hidden="true"
            className={cn(
              "text-sm leading-5 font-semibold",
              month < today.slice(0, 7) && "text-muted",
            )}
          >
            {shortMonth(month, locale)}
          </h3>
          <ul className="min-w-0">
            {rows.map((holiday) => {
              const past = holiday.date < today;
              return (
                <li key={holiday.id} data-past={past || undefined}>
                  {renderRow(holiday) ?? (
                    <div
                      className={cn(
                        "flex min-h-9 items-center gap-3 text-sm leading-5",
                        past && "text-muted",
                        holiday.id === nextId && "font-semibold",
                      )}
                    >
                      <time
                        dateTime={holiday.date}
                        className="flex w-16 shrink-0 justify-between tabular-nums"
                      >
                        <span className="font-normal text-muted">
                          {weekdayOf(holiday.date, locale)}
                        </span>
                        <span>{Number(holiday.date.slice(8))}</span>
                      </time>
                      <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                        {nameIn(locale, holiday)}
                      </span>
                      <span className="flex shrink-0 text-muted">
                        {actions(holiday)}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
