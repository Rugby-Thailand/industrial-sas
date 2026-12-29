"use client";

import {
  ArrowRight,
  Check,
  Lock,
  Pencil,
  Plus,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { optionClasses } from "@/components/ui/optionClasses";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useCan } from "@/hooks/useCan";
import { useKeptResult } from "@/hooks/useKeptResult";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { dateFormat, intlLocale } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

import { isIsoDate } from "../../../../convex/model/hr/calendar";
import {
  commonEra,
  LEAST_HOLIDAYS,
  mayMove,
  peopleOn,
  substituteDay,
  UNKNOWN_WEEK,
  type WorkWeek,
} from "../../../../convex/model/hr/thaiHolidays";
import { HrInlineError } from "../HrShared";
import { HrSiteChecklist } from "../HrSiteSelect";
import { Ring } from "../parts/Ring";
import { shortDate } from "../parts/shortDate";
import type { HrWriteState } from "../useHrWrite";
import { HolidayFeedback } from "./HolidayFeedback";
import { useHolidayWrite } from "./useHolidayWrite";
import {
  chooseFrom,
  countDays,
  daysToSave,
  isStart,
  nameIn,
  placed,
  problemOf,
  standInName,
  startList,
  type Holiday,
  type ListDay,
  type Problem,
  type Start,
} from "./yearList";

/** One save may reach this many workplaces. */
const MOST_SITES = 20;

type Named = {
  readonly date: string;
  readonly name: string;
  readonly nameEn?: string;
};
export interface SiteChange {
  readonly warehouseId: string;
  readonly name: string;
  readonly added: readonly Named[];
  readonly moved: readonly (Named & { readonly from: string })[];
  readonly renamed: readonly (Named & { readonly from: string })[];
  readonly removed: readonly Named[];
  readonly kept: readonly (Named & {
    readonly why: "CLOSED" | "NOT_ALLOWED";
    readonly stays?: string;
  })[];
  readonly before: readonly Named[];
  readonly fingerprint: string;
}
type Seen = Readonly<Pick<SiteChange, "warehouseId" | "fingerprint">>;
type Counts = Readonly<
  Record<"added" | "moved" | "renamed" | "removed", number>
>;
/** The command that puts every workplace back as it was. */
export interface YearUndo {
  readonly year: number;
  readonly lists: readonly {
    readonly warehouseIds: readonly string[];
    readonly days: readonly Named[];
  }[];
  readonly expected: Counts;
  /** The lists as they were saved; anything done since then stays. */
  readonly seen: readonly Seen[];
}
type WeekAnswer =
  | undefined
  | { readonly ok: false }
  | {
      readonly ok: true;
      readonly value:
        { readonly ok: false } | ({ readonly ok: true } & WorkWeek);
    };
type PlanAnswer =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value:
        | { readonly ok: false; readonly code: string }
        | { readonly ok: true; readonly sites: readonly SiteChange[] };
    };

const countsOf = (sites: readonly SiteChange[]): Counts => {
  const sum = (kind: keyof Counts) =>
    sites.reduce((total, site) => total + site[kind].length, 0);
  return {
    added: sum("added"),
    moved: sum("moved"),
    renamed: sum("renamed"),
    removed: sum("removed"),
  };
};

/** A whole year: tick the days, tick the workplaces, look, save once. */
export function MakeYear({
  year,
  shownYear,
  siteId,
  saved,
  last,
  onBack,
  onSaved,
}: {
  readonly year: number;
  /** The year as people of this language write it. */
  readonly shownYear: number;
  readonly siteId: string;
  readonly saved: readonly Holiday[];
  /** The holidays of the year before. */
  readonly last: readonly Holiday[];
  readonly onBack: () => void;
  readonly onSaved: (undo: YearUndo | null) => void;
}) {
  const t = useTranslations("Hr.holidayYear");
  const form = useTranslations("Hr.form");
  const locale = useLocale();
  const id = useId();
  const access = useHrAccess();
  const canUpdate = useCan("companyHolidays", "update");
  const canDelete = useCan("companyHolidays", "delete");

  const [first] = useState(() => startList(year, saved, last));
  const [firstSites] = useState<readonly string[]>(() =>
    access.sitesComplete !== false && access.sites.length <= MOST_SITES
      ? access.sites.map((site) => site.id)
      : [siteId],
  );
  const [days, setDays] = useState(first);
  const [sites, setSites] = useState(firstSites);
  const [open, setOpen] = useState<string | null>(null);

  const saveYear = useMutation(hrRefs.saveHolidayYear);
  const write = useHolidayWrite(`holiday-year:${year}`);
  const guard = useDraftGuard(
    (days !== first || sites !== firstSites) && write.state.kind !== "SAVED",
    () => {
      setDays(first);
      setSites(firstSites);
      setOpen(null);
    },
    write.pending,
  );

  const fits = sites.length > 0 && sites.length <= MOST_SITES;
  const weekAnswer = useQuery(
    hrRefs.holidayWorkdays,
    fits ? ({ year, warehouseIds: sites } as never) : "skip",
  ) as WeekAnswer;
  const liveWeek =
    weekAnswer === undefined
      ? undefined
      : weekAnswer.ok && weekAnswer.value.ok
        ? weekAnswer.value
        : UNKNOWN_WEEK;
  // The days stay where they are while other workplaces are looked up.
  const { data: keptWeek } = useKeptResult(
    liveWeek,
    "week",
    JSON.stringify(sites),
  );
  const week = keptWeek ?? UNKNOWN_WEEK;

  const problem = problemOf(days, year, week);
  const dates = placed(days, week);
  const count = countDays(days, week);
  const lists = [{ warehouseIds: sites, days: daysToSave(days, week) }];
  const ready = problem === null && fits && liveWeek !== undefined;
  const answer = useQuery(
    hrRefs.planHolidayYear,
    ready ? ({ year, lists } as never) : "skip",
  ) as PlanAnswer;
  const live = answer?.ok && answer.value.ok ? answer.value.sites : undefined;
  const refused =
    answer?.ok === true && !answer.value.ok ? answer.value.code : null;
  // The last answer stays, dimmed, while the next tick is worked out.
  const { data: shown, stale } = useKeptResult(
    live,
    ready && refused === null ? "plan" : null,
    JSON.stringify(lists),
  );
  const counts = countsOf(shown ?? []);
  const total = counts.added + counts.moved + counts.renamed + counts.removed;

  const edit = (next: readonly ListDay[]) => {
    if (!write.locked) write.reset();
    setDays(next);
  };
  const change = (key: string, patch: Partial<ListDay>) =>
    edit(days.map((day) => (day.key === key ? { ...day, ...patch } : day)));

  const undoOf = (
    plans: readonly SiteChange[],
    seen: readonly Seen[],
  ): YearUndo | null => {
    const was = countsOf(plans);
    // Putting it back needs the rights for the opposite changes.
    if (
      (was.added > 0 && !canDelete) ||
      (was.moved + was.renamed > 0 && !canUpdate)
    )
      return null;
    return {
      year,
      lists: plans.map((plan) => ({
        warehouseIds: [plan.warehouseId],
        days: plan.before,
      })),
      expected: { ...was, added: was.removed, removed: was.added },
      seen,
    };
  };
  const [sent, setSent] = useState<readonly SiteChange[]>([]);
  const settled = (
    state: HrWriteState<unknown>,
    plans: readonly SiteChange[] = sent,
  ) => {
    if (state.kind !== "SAVED") return;
    // An answer that had to be asked for again does not say what was saved.
    const { after } = state.value as { readonly after?: readonly Seen[] };
    guard.settle(() =>
      onSaved(
        plans.length === 0 || after === undefined ? null : undoOf(plans, after),
      ),
    );
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (write.locked || live === undefined || total === 0) return;
    setSent(live);
    settled(
      await write.submit(t("setYear", { year: shownYear }), (requestId) =>
        saveYear({
          requestId,
          year,
          lists,
          expected: countsOf(live),
          seen: live.map(({ warehouseId, fingerprint }) => ({
            warehouseId,
            fingerprint,
          })),
        } as never),
      ),
      live,
    );
  };

  const say = (issue: Problem) => {
    const name = nameIn(locale, issue.day) || t("newDay");
    return issue.kind === "TWICE"
      ? t("problem.TWICE", { date: shortDate(issue.date, locale) })
      : t(`problem.${issue.kind}`, { name, year: shownYear });
  };
  const why =
    problem !== null
      ? say(problem)
      : sites.length === 0
        ? t("problem.SITES")
        : sites.length > MOST_SITES
          ? t("problem.MANY", { count: MOST_SITES })
          : shown !== undefined && !stale && total === 0
            ? t("noChange")
            : null;

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={t("setYear", { year: shownYear })}
      className="max-w-5xl"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-lg font-semibold tabular-nums">
          {t("yearTitle", { year: shownYear })}
        </h2>
        {last.length === 0 ? null : (
          <div
            role="group"
            aria-label={t("startFrom")}
            className="flex flex-wrap gap-2"
          >
            {(["LAST", "PUBLIC"] as const satisfies readonly Start[]).map(
              (start) => (
                <Button
                  key={start}
                  type="button"
                  variant="outline"
                  aria-pressed={isStart(days, start)}
                  disabled={write.locked}
                  className={optionClasses(isStart(days, start))}
                  onClick={() => edit(chooseFrom(days, start))}
                >
                  {t(`start.${start}`, { year: shownYear - 1 })}
                </Button>
              ),
            )}
          </div>
        )}
      </div>

      <div className="mt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-12">
        <fieldset disabled={write.locked} className="min-w-0">
          <legend className="sr-only">{t("days")}</legend>
          <ul className="divide-y divide-border">
            {days.map((day) => (
              <DayRow
                key={day.key}
                day={day}
                year={year}
                week={keptWeek}
                date={dates.get(day.key) ?? ""}
                open={open === day.key}
                onOpen={(next) => setOpen(next ? day.key : null)}
                onChange={(patch) => change(day.key, patch)}
                onRemove={
                  day.source === "OWN"
                    ? () => edit(days.filter((one) => one.key !== day.key))
                    : undefined
                }
              />
            ))}
          </ul>
          <Button
            type="button"
            variant="ghost"
            className="mt-1 -ml-2"
            onClick={() => {
              const key = `own-${crypto.randomUUID()}`;
              edit([
                ...days,
                {
                  key,
                  source: "OWN",
                  on: true,
                  base: "",
                  move: false,
                  name: "",
                  nameEn: "",
                  type: "COMPANY",
                },
              ]);
              setOpen(key);
            }}
          >
            <Plus aria-hidden="true" />
            {t("addDay")}
          </Button>
        </fieldset>

        <div className="mt-6 space-y-6 lg:mt-0">
          {access.sites.length > 1 || access.sitesComplete === false ? (
            <fieldset disabled={write.locked} className="min-w-0">
              <legend className="text-sm font-semibold">{t("sites")}</legend>
              <HrSiteChecklist
                surface="holiday-year"
                value={sites}
                onChange={(next) => {
                  if (!write.locked) write.reset();
                  setSites(next);
                }}
                emptyLabel={t("noSites")}
              />
            </fieldset>
          ) : null}
          <section
            id={`${id}-changes`}
            aria-labelledby={`${id}-changes-title`}
            aria-busy={stale}
            className={cn("min-w-0 scroll-mt-4", stale && "opacity-60")}
          >
            <h3 id={`${id}-changes-title`} className="text-sm font-semibold">
              {t("changes")}
            </h3>
            {refused !== null ? <HrInlineError code={refused} /> : null}
            {shown === undefined ? (
              ready && refused === null ? (
                <p role="status" className="mt-1 text-sm text-muted">
                  {t("looking")}
                </p>
              ) : null
            ) : (
              <Changes sites={shown} />
            )}
          </section>
        </div>
      </div>

      <StickyActionBar className="grid gap-2">
        <HolidayFeedback write={write} onSettled={settled} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Ring
            done={count}
            total={LEAST_HOLIDAYS}
            label={t("countOf", { count, least: LEAST_HOLIDAYS })}
            className="size-9 [&>span]:text-xs [&>span_svg]:size-4"
          />
          <div className="min-w-0 flex-1 text-sm">
            <p aria-hidden="true" className="font-medium tabular-nums">
              {count < LEAST_HOLIDAYS
                ? t("countOf", { count, least: LEAST_HOLIDAYS })
                : t("count", { count })}
            </p>
            {why !== null ? (
              <p id={`${id}-why`} role="status" className="text-xs leading-4">
                {why}
              </p>
            ) : shown === undefined ? null : (
              <p className="flex flex-wrap gap-x-3 text-xs leading-4 text-muted">
                {MARKS.map(({ kind, Icon }) => {
                  const number =
                    kind === "kept"
                      ? shown.reduce((sum, site) => sum + site.kept.length, 0)
                      : counts[kind];
                  return number === 0 ? null : (
                    <span
                      key={kind}
                      className="inline-flex items-center gap-1 tabular-nums"
                    >
                      <Icon aria-hidden="true" className="size-3.5" />
                      {/* A phone has room for the sign and the number. */}
                      <span aria-hidden="true" className="sm:hidden">
                        {number}
                      </span>
                      <span className="max-sm:sr-only">
                        {t(`total.${kind}`, { count: number })}
                      </span>
                    </span>
                  );
                })}
              </p>
            )}
          </div>
          <div className="ml-auto flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={write.pending}
              onClick={onBack}
            >
              {form("cancel")}
            </Button>
            <Button
              type="submit"
              data-testid="holiday-year-save"
              disabled={
                write.locked || why !== null || live === undefined || stale
              }
              pending={write.pending}
              {...(why === null ? {} : { "aria-describedby": `${id}-why` })}
            >
              {sites.length > 1
                ? t("saveFor", { count: sites.length })
                : t("save")}
            </Button>
          </div>
        </div>
      </StickyActionBar>
    </form>
  );
}

const longWeekday = (date: string, locale: string) =>
  dateFormat(intlLocale(locale), { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );

function DayRow({
  day,
  year,
  week,
  date,
  open,
  onOpen,
  onChange,
  onRemove,
}: {
  readonly day: ListDay;
  readonly year: number;
  /** When people work; undefined while it is looked up. */
  readonly week: WorkWeek | undefined;
  /** Where the day falls, with its substitute day counted in. */
  readonly date: string;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onChange: (patch: Partial<ListDay>) => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const t = useTranslations("Hr.holidayYear");
  const locale = useLocale();
  const id = useId();
  const name = nameIn(locale, day) || t("newDay");
  // A date still being typed has another year, so its field stays open.
  const known = isIsoDate(day.base) && day.base.startsWith(`${year}-`);
  const movable =
    week !== undefined && known && mayMove(day.base, week) ? week : null;
  const moved = movable !== null && date !== day.base;
  const long = (value: string) => shortDate(value, locale, { weekday: true });
  // Not moved yet: the first day that could stand in for it.
  const other = moved
    ? day.base
    : movable === null
      ? null
      : substituteDay(day.base, movable);
  const working = movable === null ? 0 : peopleOn(day.base, movable);
  const asksDate = !known && !open;
  const setBase = (value: string) => onChange({ base: commonEra(value) });
  return (
    <li className={cn("py-0.5", !day.on && "text-muted")}>
      <div className="flex min-h-10 items-center gap-1">
        <label className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm leading-5">
          <CheckboxControl
            checked={day.on}
            onChange={(event) => onChange({ on: event.target.checked })}
          />
          <span className="w-22 shrink-0 tabular-nums">
            {known && isIsoDate(date) ? long(date) : t("noDate")}
          </span>
          <span
            className={cn("min-w-0 wrap-anywhere", day.on && "font-medium")}
          >
            {moved ? nameIn(locale, standInName(day.name, day.nameEn)) : name}
          </span>
        </label>
        <IconButton
          label={t(open ? "done" : "editDay", { name })}
          aria-expanded={open}
          onClick={() => onOpen(!open)}
        >
          {open ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />}
        </IconButton>
        {onRemove === undefined ? null : (
          <IconButton label={t("remove", { name })} onClick={onRemove}>
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {movable === null || !day.on ? null : (
        <div className="mb-1 ml-7 flex flex-wrap items-center gap-x-3 text-xs">
          {working > 0 || !movable.complete ? (
            <span className="text-muted">
              {t(working > 0 ? "working" : "workingUnknown", {
                count: working,
                day: longWeekday(day.base, locale),
              })}
            </span>
          ) : null}
          {other === null ? null : (
            <button
              type="button"
              onClick={() => onChange({ move: !moved })}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-link focus-ring hover:underline"
            >
              <ArrowRight
                aria-hidden="true"
                className={cn("size-3.5", moved && "rotate-180")}
              />
              {t(moved ? "keepDay" : "moveDay", { date: long(other) })}
            </button>
          )}
        </div>
      )}
      {asksDate && day.on ? (
        <FormField
          id={`${id}-ask`}
          label={t("dateOf", { name })}
          className="mb-2 ml-7 max-w-56"
        >
          {(field) => (
            <Input
              {...field}
              type="date"
              min={`${year}-01-01`}
              max={`${year}-12-31`}
              value={day.base}
              onChange={(event) => setBase(event.target.value)}
            />
          )}
        </FormField>
      ) : null}
      {open ? (
        <div className="mb-3 ml-7 grid gap-3 text-text sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
          <FormField id={`${id}-date`} label={t("date")}>
            {(field) => (
              <Input
                {...field}
                type="date"
                min={`${year}-01-01`}
                max={`${year}-12-31`}
                value={day.base}
                onChange={(event) => setBase(event.target.value)}
              />
            )}
          </FormField>
          <FormField id={`${id}-name`} label={t("name")}>
            {(field) => (
              <Input
                {...field}
                value={day.name}
                maxLength={100}
                onChange={(event) => onChange({ name: event.target.value })}
              />
            )}
          </FormField>
          <FormField id={`${id}-name-en`} label={t("nameEn")}>
            {(field) => (
              <Input
                {...field}
                lang="en"
                value={day.nameEn}
                maxLength={100}
                onChange={(event) => onChange({ nameEn: event.target.value })}
              />
            )}
          </FormField>
        </div>
      ) : null}
    </li>
  );
}

const MARKS: readonly {
  readonly kind: keyof Counts | "kept";
  readonly Icon: LucideIcon;
}[] = [
  { kind: "added", Icon: Plus },
  { kind: "moved", Icon: ArrowRight },
  { kind: "renamed", Icon: Pencil },
  { kind: "removed", Icon: Trash2 },
  { kind: "kept", Icon: Lock },
];

/** What changes, said once for the workplaces where it is the same. */
function Changes({ sites }: { readonly sites: readonly SiteChange[] }) {
  const t = useTranslations("Hr.holidayYear");
  const locale = useLocale();
  const groups = new Map<string, SiteChange[]>();
  for (const site of sites) {
    const { added, moved, renamed, removed, kept } = site;
    const same = JSON.stringify([added, moved, renamed, removed, kept]);
    groups.set(same, [...(groups.get(same) ?? []), site]);
  }
  const day = (date: string) => shortDate(date, locale);
  const line = (key: string, Icon: LucideIcon, text: ReactNode) => (
    <li key={key} className="flex gap-2 py-0.5">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
      <span className="min-w-0 wrap-anywhere">{text}</span>
    </li>
  );
  return (
    <div className="divide-y divide-border">
      {[...groups].map(([key, [site, ...others]]) => (
        <div key={key} className="py-2 text-sm leading-5">
          {sites.length > 1 ? (
            <p className="mb-0.5 text-muted">
              {[site!, ...others].map((one) => one.name).join(", ")}
            </p>
          ) : null}
          <ul>
            {site!.added.length > 0
              ? line(
                  "added",
                  Plus,
                  t("total.added", { count: site!.added.length }),
                )
              : null}
            {site!.moved.map((one) =>
              line(
                `moved ${one.from}`,
                ArrowRight,
                t("line.moved", {
                  name: nameIn(locale, one),
                  from: day(one.from),
                  date: day(one.date),
                }),
              ),
            )}
            {site!.renamed.map((one) =>
              line(
                `renamed ${one.date}`,
                Pencil,
                t("line.renamed", {
                  from: one.from,
                  name: nameIn(locale, one),
                  date: day(one.date),
                }),
              ),
            )}
            {site!.removed.map((one) =>
              line(
                `removed ${one.date}`,
                Trash2,
                t("line.removed", {
                  name: nameIn(locale, one),
                  date: day(one.date),
                }),
              ),
            )}
            {site!.kept.map((one) =>
              line(
                `kept ${one.date}`,
                Lock,
                one.stays === undefined
                  ? t(`line.${one.why}`, {
                      name: nameIn(locale, one),
                      date: day(one.date),
                    })
                  : t("line.STAYS", {
                      name: nameIn(locale, one),
                      from: day(one.stays),
                      date: day(one.date),
                    }),
              ),
            )}
            {key === "[[],[],[],[],[]]" ? (
              <li className="text-muted">{t("noChange")}</li>
            ) : null}
          </ul>
        </div>
      ))}
    </div>
  );
}
