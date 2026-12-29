"use client";

import { Repeat, Search, Settings2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { useBackDisclosure } from "@/hooks/useBackDisclosure";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import { addDays } from "../format";
import { useHrListCriteria } from "../HrListCriteria";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "../HrPagedList";
import {
  HrGate,
  HrInlineError,
  useHrBack,
  useHrError,
  WriteFeedback,
} from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { WeekGrid } from "../parts/WeekGrid";
import { CorrectDay } from "./CorrectDay";
import { dayText, hoursText, monthText, weekText } from "./dates";
import { RepeatPattern, type Repeated } from "./RepeatPattern";
import { SHIFT_LIST_ROUTE } from "./routes";
import { MarkIcon, ShiftIcon } from "./ShiftIcon";
import type { RosterAnswer, RosterCell, RosterPerson } from "./types";
import { useMarkText } from "./useMarkText";
import { useRosterChanges } from "./useRosterChanges";
import { WeekBar, type BarMessage } from "./WeekBar";
import {
  byStart,
  cellKey,
  closedBy,
  countPeople,
  daysOfPerson,
  letteringOf,
  markOf,
  observedAgain,
  peopleOnDate,
  pickedOf,
  shiftKind,
  shortName,
  stillOpen,
  toggleDays,
  weekStart,
  type Picked,
  type Selection,
  type Target,
} from "./weekModel";
import { WeekPicker } from "./WeekPicker";

/** Lift what was tapped above the bar that the tap brought up. */
function clearOf(bar: Element, tapped: Element) {
  const hidden =
    tapped.getBoundingClientRect().bottom - bar.getBoundingClientRect().top;
  if (hidden <= 0) return;
  let page = tapped.parentElement;
  while (page && !/auto|scroll/u.test(getComputedStyle(page).overflowY))
    page = page.parentElement;
  if (page) page.scrollTop += hidden + 8;
}

const NOTHING: Selection = new Map();
const DEFAULTS = { site: "", department: "", week: "", q: "" } as const;

/** The week of shifts: tap days, a name or a date, then a shift. */
export function HrShiftsScreen() {
  const t = useTranslations("Hr.shifts");
  const access = useHrAccess();
  const back = useHrBack();
  const usable =
    access.status !== "LOADING" &&
    access.permissions.includes(HR_CODES.schedule) &&
    access.timezoneSupported &&
    access.today !== null &&
    access.today !== undefined;
  if (usable) return <ShiftsWeek today={access.today} />;
  return (
    <>
      <PageHeader
        title={t("title")}
        compact
        {...back}
        backFallbackHref={null}
      />
      <HrGate code={HR_CODES.schedule}>{null}</HrGate>
    </>
  );
}

type Note =
  | { readonly kind: "MESSAGE"; readonly message: BarMessage }
  | { readonly kind: "CORRECTED"; readonly count: number }
  | { readonly kind: "REPEATED"; readonly result: Repeated };

function ShiftsWeek({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.shifts");
  const w = useTranslations("Hr.shifts.week");
  const locale = useLocale();
  const id = useId();
  const access = useHrAccess();
  const back = useHrBack();
  const error = useHrError();
  const { text, why } = useMarkText();
  const [criteria, update, entry] = useHrListCriteria(DEFAULTS, "shifts");
  const site = criteria.site || (access.sites[0]?.id ?? "");
  const thisWeek = weekStart(today)!;
  const from = weekStart(criteria.week) ?? thisWeek;
  const weekOf = (monday: string) => ({
    warehouseId: site,
    from: monday,
    to: addDays(monday, 6),
    ...(criteria.q === "" ? {} : { search: criteria.q }),
    ...(criteria.department === ""
      ? {}
      : { departmentId: criteria.department }),
  });
  const { view, paging } = useHrPagedQuery(
    hrRefs.roster,
    site === "" ? "skip" : weekOf(from),
    "roster-week",
    entry,
    false,
    50,
  );
  const live =
    view.kind === "ready" ? (view.value as unknown as RosterAnswer) : undefined;
  // Another week keeps the last one in place, dimmed, until it is here.
  const kept = useKeptResult(
    live,
    view.kind === "loading" || view.kind === "ready"
      ? JSON.stringify([site, criteria.department])
      : null,
    JSON.stringify([from, criteria.q, paging.page]),
  );
  const answer = kept.data;
  const updating = kept.stale || (view.kind === "ready" && view.updating);
  const people = answer?.page ?? [];
  const shifts = answer?.shifts ?? [];

  const departments = useQuery(hrRefs.departmentOptions, {}) as
    | undefined
    | { readonly ok: false }
    | {
        readonly ok: true;
        readonly value: {
          readonly items: readonly {
            readonly id: string;
            readonly name: string;
          }[];
        };
      };
  const departmentItems = departments?.ok ? departments.value.items : [];

  const changes = useRosterChanges({ siteId: site, people, shifts });
  usePendingGuard(changes.pending);
  const [picked, setPicked] = useState<Selection>(NOTHING);
  const selection = stillOpen(picked, people);
  const [note, setNote] = useState<Note | null>(null);
  const [correcting, setCorrecting] = useState<{
    readonly person: RosterPerson;
    readonly cell: RosterCell;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  // Back lets go of the chosen days before it leaves the page.
  const choosing = useBackDisclosure(
    selection.size > 0,
    (open) => {
      if (!open) setPicked(NOTHING);
    },
    { blocked: changes.locked },
  );
  const repeat = useWorkflowStep(
    "repeat",
    `hr-shifts-repeat:${site}`,
    answer !== undefined,
  );

  // A repeat plans days to come. From this week or an older one it starts
  // next Monday, with the people who work then, new ones included.
  const start = from > today ? from : addDays(thisWeek, 7);
  const later = useQuery(
    hrRefs.roster,
    repeat.active && start !== from && answer?.isDone && paging.page === 1
      ? { ...weekOf(start), pageSize: 50 }
      : "skip",
  ) as
    | undefined
    | { readonly ok: boolean; readonly value?: Partial<RosterAnswer> };
  const planned =
    start === from || !answer?.isDone || paging.page !== 1
      ? people
      : later?.ok === true && later.value?.isDone === true
        ? later.value.page
        : later === undefined
          ? undefined
          : people;

  const quiet = () => {
    setNote(null);
    changes.dismiss();
  };
  /** Another week, page or team starts with nothing chosen. */
  const leave = (action: () => void) => {
    quiet();
    if (selection.size === 0) action();
    else choosing.complete(action);
  };
  const say = (message: BarMessage) => {
    changes.dismiss();
    setNote({ kind: "MESSAGE", message });
  };
  const nameOf = (employeeId: string) =>
    shortName(
      people.find((person) => person.id === employeeId)?.displayName ?? "",
    );
  const dayOf = (employeeId: string, date: string) =>
    `${nameOf(employeeId)} · ${dayText(date, locale)}`;

  const choose = (days: readonly Picked[]) => {
    quiet();
    setPicked(toggleDays(selection, days));
  };
  const onDay = (person: RosterPerson, cell: RosterCell) => {
    if (changes.locked) return;
    const closed = closedBy(cell);
    if (closed === null) choose([pickedOf(person.id, cell)]);
    else if (closed === "RECORDED") {
      quiet();
      setCorrecting({ person, cell });
    } else
      say({
        tone: "CLOSED",
        title: dayOf(person.id, cell.date),
        body: why(cell) ?? "",
      });
  };
  const onPerson = (person: RosterPerson) => {
    if (changes.locked) return;
    const days = daysOfPerson(person);
    if (days.length > 0) choose(days);
    else
      say({
        tone: "CLOSED",
        title: w("personClosed", { name: shortName(person.displayName) }),
      });
  };
  const onDate = (date: string) => {
    if (changes.locked) return;
    const days = peopleOnDate(people, date);
    if (days.length > 0) choose(days);
    else
      say({
        tone: "CLOSED",
        title: w("nobodyOpen", { date: dayText(date, locale) }),
      });
  };

  const bar = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const tapped = useRef<Element | null>(null);
  useEffect(() => {
    const shown = bar.current?.firstElementChild;
    const spot = tapped.current;
    tapped.current = null;
    if (shown && spot) clearOf(shown, spot);
  }, [selection, note]);
  /** The pressed button is gone; keep the keyboard where the days are. */
  const backToGrid = () => {
    if (bar.current?.contains(document.activeElement))
      grid.current
        ?.querySelector<HTMLElement>('[data-spot][tabindex="0"]')
        ?.focus({ preventScroll: true });
  };
  type Result = Awaited<ReturnType<typeof changes.save>>;
  const settle = (result: Result) => {
    if (result === null || result.kind === "REFUSED") return;
    if (result.kind === "UNDONE") {
      backToGrid();
      return;
    }
    // What was saved is no longer chosen; a refused month still is.
    const saved = new Set(
      result.changed.map((day) => cellKey(day.employeeId, day.date)),
    );
    backToGrid();
    setPicked((current) => {
      const next = new Map([...current].filter(([key]) => !saved.has(key)));
      return next.size === 0 ? NOTHING : next;
    });
  };
  const set = async (target: Target) => {
    setNote(null);
    settle(await changes.save(target, [...selection.values()]));
  };
  // Somebody was first: keep the days and look at them as they are now.
  const refusedCode =
    changes.outcome?.kind === "REFUSED" || changes.outcome?.kind === "PART"
      ? changes.outcome.code
      : null;
  const [observed, setObserved] = useState<object | null>(null);
  if (
    refusedCode === "ROSTER_STALE" &&
    observed !== changes.outcome &&
    changes.outcome !== null
  ) {
    setObserved(changes.outcome);
    setPicked(observedAgain(selection, people));
  }

  const message = ((): BarMessage | null => {
    const { outcome } = changes;
    if (outcome?.kind === "SAVED")
      return {
        tone: "DONE",
        title: w("saved", {
          count: new Set(outcome.changed.map((day) => day.employeeId)).size,
        }),
      };
    if (outcome?.kind === "UNDONE")
      return {
        tone: "DONE",
        title: w("undone"),
        ...(outcome.left.length === 0
          ? {}
          : {
              body: w("left", { count: outcome.left.length }),
              details: outcome.left.map(
                (day) =>
                  `${dayOf(day.employeeId, day.date)} · ${w(`leftWhy.${day.why}`)}`,
              ),
            }),
      };
    if (outcome?.kind === "REFUSED" || outcome?.kind === "PART") {
      const reason =
        outcome.code === "ROSTER_STALE" ? w("stale") : error(outcome.code);
      return outcome.kind === "REFUSED"
        ? { tone: "PROBLEM", title: reason }
        : {
            tone: "PROBLEM",
            title: w("partSaved", {
              saved: monthText(outcome.savedMonth, locale),
              refused: monthText(outcome.refusedMonth, locale),
            }),
            body: reason,
          };
    }
    if (note?.kind === "MESSAGE") return note.message;
    if (note?.kind === "CORRECTED")
      return { tone: "DONE", title: t("correct.done", { count: note.count }) };
    if (note?.kind === "REPEATED")
      return {
        tone: "DONE",
        title: w("saved", { count: note.result.people }),
        ...(note.result.skipped === 0
          ? {}
          : {
              body: t("repeat.skipped", { count: note.result.skipped }),
              details: note.result.details,
            }),
      };
    return null;
  })();
  const undoable =
    changes.outcome?.kind === "SAVED" || changes.outcome?.kind === "PART"
      ? changes.outcome.changed
      : null;

  const whole = paging.page === 1 && criteria.q === "";
  const counts = answer === undefined ? null : countPeople(answer, whole);
  const partial = answer !== undefined && !(whole && answer.isDone);
  const holdsPeople = people.length > 0;
  const selectSites = access.sites.length > 1 || access.sitesComplete === false;
  const active = byStart(shifts.filter((shift) => shift.status === "ACTIVE"));
  const marks = people.flatMap((person) =>
    person.cells.map((cell) => markOf(cell, shifts)),
  );
  const lettering = letteringOf(marks, shifts);
  // People's own hours differ, so each start and end is one line of the key.
  const usuals = [
    ...new Map(
      marks.flatMap((mark) =>
        mark.kind === "USUAL" ? [[hoursText(mark.hours), mark] as const] : [],
      ),
    ).values(),
  ];
  const week =
    answer === undefined
      ? ""
      : weekText(answer.dates[0]!.date, answer.dates.at(-1)!.date, locale);

  if (repeat.active && answer !== undefined)
    return (
      <RepeatPattern
        siteId={site}
        start={start}
        people={planned?.filter((person) => person.status === "ACTIVE")}
        team={
          departmentItems.find((item) => item.id === criteria.department)
            ?.name ?? w("everyone")
        }
        shifts={active}
        onBack={repeat.back}
        onApplied={(result) =>
          repeat.complete(() => {
            changes.dismiss();
            setNote({ kind: "REPEATED", result });
            const monday = weekStart(result.from) ?? thisWeek;
            update({ week: monday === thisWeek ? "" : monday });
          })
        }
      />
    );

  return (
    <>
      <PageHeader title={t("title")} compact {...back} backFallbackHref={null}>
        {/* A team that fits on one page needs no search. */}
        {partial && criteria.q === "" && !searching ? (
          <IconButton
            label={t("searchEmployee")}
            onClick={() => setSearching(true)}
          >
            <Search aria-hidden="true" />
          </IconButton>
        ) : null}
        <IconButton
          label={w("repeat")}
          disabled={changes.locked || updating || !holdsPeople}
          onClick={() => leave(repeat.enter)}
        >
          <Repeat aria-hidden="true" />
        </IconButton>
        <IconButton label={w("list")} asChild>
          <Link href={SHIFT_LIST_ROUTE}>
            <Settings2 aria-hidden="true" />
          </Link>
        </IconButton>
      </PageHeader>
      <HrGate code={HR_CODES.schedule}>
        <div className="flex flex-wrap items-center gap-2">
          {selectSites ? (
            <div className="min-w-0 flex-[1_1_7.5rem] sm:max-w-56">
              <Label htmlFor={`${id}-site`} className="sr-only">
                {t("site")}
              </Label>
              <HrSiteSelect
                id={`${id}-site`}
                surface="roster-site"
                value={site}
                onChange={(next) =>
                  leave(() => update({ site: next, department: "" }))
                }
                placeholder={t("chooseSite")}
                emptyLabel={t("noSites")}
                disabled={changes.locked}
              />
            </div>
          ) : null}
          {departmentItems.length > 0 ? (
            <SelectControl
              label={w("department")}
              value={criteria.department}
              onValueChange={(department) =>
                leave(() => update({ department }))
              }
              placeholder={w("everyone")}
              emptyLabel={w("everyone")}
              disabled={changes.locked}
              className="min-w-0 flex-[1_1_7.5rem] sm:max-w-56"
              options={[
                { value: "", label: w("everyone") },
                ...departmentItems.map((item) => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          ) : null}
          <div className="ml-auto">
            <WeekPicker
              from={from}
              today={today}
              disabled={changes.locked}
              onChange={(monday) =>
                leave(() => update({ week: monday === thisWeek ? "" : monday }))
              }
            />
          </div>
          {searching || criteria.q !== "" ? (
            <HrSearchField
              id={`${id}-search`}
              label={t("searchEmployee")}
              value={criteria.q}
              pause={changes.locked}
              onSettled={(q) => leave(() => update({ q }, true))}
              className="w-full sm:order-first sm:w-56"
            />
          ) : null}
        </div>
        <div
          ref={grid}
          className="mt-1"
          onClickCapture={(event) => {
            const spot = (event.target as Element).closest("tbody [data-spot]");
            // A name or a day; the dates on top are always in sight.
            tapped.current = spot;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && selection.size > 0 && !changes.locked)
              setPicked(NOTHING);
          }}
        >
          {site === "" ? (
            <EmptyState title={t("noSites")} body={t("chooseSiteHint")} />
          ) : answer === undefined ? (
            <HrPagedState
              view={view}
              refused={(code) => <HrInlineError code={code} />}
            >
              {() => null}
            </HrPagedState>
          ) : (
            <UpdatingRegion updating={updating}>
              {holdsPeople ? (
                <>
                  <WeekGrid
                    answer={answer}
                    counts={counts}
                    corner={
                      partial
                        ? w("employee")
                        : w("people", { count: people.length })
                    }
                    week={week}
                    selected={selection}
                    onDay={onDay}
                    onPerson={onPerson}
                    onDate={onDate}
                  />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-sm leading-6 text-muted">
                    <p>
                      {w("hint")}
                      {people.some((person) =>
                        person.cells.some((cell) => cell.lock === "RECORDED"),
                      ) ? (
                        <span className="block text-xs leading-5">
                          {w("paleHint")}
                        </span>
                      ) : null}
                      {partial && departmentItems.length > 0 ? (
                        <span className="block text-xs leading-5">
                          {w("countsHidden")}
                        </span>
                      ) : null}
                    </p>
                    <ul className="flex flex-wrap gap-x-4 gap-y-1">
                      {active.map((shift) => (
                        <li
                          key={shift.id}
                          className="flex items-center gap-1.5 whitespace-nowrap tabular-nums"
                          title={text({ kind: "SHIFT", shift })}
                        >
                          <ShiftIcon
                            startTime={shift.startTime}
                            color={shift.color}
                          />
                          {lettering.codes.has(shiftKind(shift.startTime)) ? (
                            <span className="font-semibold text-text">
                              {shift.code}
                            </span>
                          ) : null}
                          {counts === null ? <span>{shift.name}</span> : null}
                          {hoursText(shift)}
                        </li>
                      ))}
                      {usuals.map((usual) => (
                        <li
                          key={hoursText(usual.hours)}
                          className="flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <MarkIcon mark={usual} />
                          {w("usual")}
                          <span className="tabular-nums">
                            {hoursText(usual.hours)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <EmptyState title={t("noEmployees")} body={w("noPeopleHint")} />
              )}
            </UpdatingRegion>
          )}
        </div>
        {site === "" ? null : (
          <CursorPagination
            {...paging}
            label={t("rosterPagination")}
            disabled={changes.locked}
            onPrevious={() => leave(paging.onPrevious)}
            onNext={() => leave(paging.onNext)}
          />
        )}
        <div ref={bar} className="contents">
          <WeekBar
            count={selection.size}
            shifts={shifts}
            pending={changes.pending}
            locked={changes.locked}
            message={message}
            feedback={
              changes.state.kind === "UNCERTAIN" ||
              changes.state.kind === "DENIED" ||
              changes.state.kind === "RECONCILED" ? (
                <WriteFeedback
                  state={changes.state}
                  onRetry={() => void changes.retry().then(settle)}
                />
              ) : null
            }
            onSet={(target) => void set(target)}
            onClear={() => setPicked(NOTHING)}
            onUndo={
              undoable === null
                ? null
                : () => void changes.undo(undoable).then(settle)
            }
            onDismiss={quiet}
          />
        </div>
        <CorrectDay
          siteId={site}
          day={correcting}
          shifts={active}
          onClose={() => setCorrecting(null)}
          onDone={(count) => {
            setCorrecting(null);
            setNote({ kind: "CORRECTED", count });
          }}
        />
      </HrGate>
    </>
  );
}
