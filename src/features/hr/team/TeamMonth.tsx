"use client";

import { ChevronLeft, ChevronRight, CircleCheck, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { Skeleton } from "@/components/ui/skeleton";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES } from "@/lib/navigation";

import {
  SHEET_GROUP_KEYS,
  SHEET_GROUPS,
  type SheetGroup,
} from "../../../../convex/model/hr/timeStatus";
import { formatBusinessDate } from "../format";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError } from "../HrShared";
import { HrSiteSelect, siteLabel } from "../HrSiteSelect";
import { keepDates } from "../parts/keepWords";
import { NumberChoices } from "../parts/StatusBar";
import { periodName } from "../periods/month";
import { MonthRows } from "./MonthRows";
import { dayToOpen, PersonMonth } from "./PersonMonth";
import { RangeButton } from "./RangeButton";
import { GROUP_ICON, type SheetPerson } from "./sheetMarks";
import {
  chosenRange,
  datesOf,
  isMonth,
  lastDays,
  readRange,
  turnRange,
  untilToday,
  writeRange,
} from "./sheetRange";
import { TimeDownload } from "./TimeDownload";

/** What the month is narrowed by, in the address. */
export const MONTH_CRITERIA = {
  from: "",
  to: "",
  q: "",
  show: "",
  department: "",
  /** Only in links to the old list of past days; `certified` are settled days. */
  tab: "",
} as const;
type Criteria = Readonly<
  Record<keyof typeof MONTH_CRITERIA | "site" | "view", string>
>;

/** Who may read the names of departments (`ORG_OPTIONS`). */
const DEPARTMENT_CODES = [
  HR_CODES.peopleRead,
  HR_CODES.schedule,
  HR_CODES.rules,
];

/**
 * A month of everybody one looks after, a mark a day. Two questions to the
 * server: the page of people, and how many of all of them each chip will list.
 */
export function TeamMonth({
  criteria: asked,
  setCriteria: ask,
  entry,
  today,
}: {
  readonly criteria: Criteria;
  readonly setCriteria: (patch: Partial<Criteria>, typing?: boolean) => void;
  readonly entry: string | null;
  readonly today: string;
}) {
  const t = useTranslations("Hr.timeSheet");
  const locale = useLocale();
  const id = useId();
  // `view=days` is the way in to what is still open; the first choice made
  // there writes out what it stands for.
  const past = asked.view === "days";
  const criteria = past
    ? {
        ...asked,
        view: "month",
        // Days that were settled already have nothing left to fix.
        show:
          asked.show || (asked.tab.toLowerCase() === "certified" ? "" : "fix"),
        tab: "",
        ...(asked.from === "" ? lastDays(today) : {}),
      }
    : asked;
  const setCriteria = (patch: Partial<Criteria>, typing?: boolean) =>
    ask(past ? { ...criteria, ...patch } : patch, typing);
  const { sites, sitesComplete, timezone = "UTC" } = useHrAccess();
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const range = readRange(criteria, today);
  const group =
    SHEET_GROUP_KEYS.find((key) => key === criteria.show.toUpperCase()) ?? null;
  const people = {
    ...(criteria.site === "" ? {} : { warehouseId: criteria.site }),
    ...(criteria.department === ""
      ? {}
      : { departmentId: criteria.department }),
    ...(criteria.q === "" ? {} : { search: criteria.q }),
  };
  const filter = { ...untilToday(range, today), ...people };
  const { view, paging } = useHrPagedQuery(
    hrRefs.timeBoard,
    {
      ...filter,
      ...(group === null ? {} : { chips: [...SHEET_GROUPS[group]] }),
    },
    "team-month",
    entry,
    // A punch or a correction asks again; a minute changes nothing.
    false,
  );
  const answer = useHrQuery(hrRefs.timeSummary, filter, false);
  const summary = answer?.ok && answer.value.ok ? answer.value : undefined;
  const tooMany =
    answer?.ok === true &&
    !answer.value.ok &&
    answer.value.code === "LIMIT_EXCEEDED";

  const canDepartments = useHrCan(DEPARTMENT_CODES);
  const canDownload = useHrCan(HR_CODES.export);
  const outcome = useQuery(
    hrRefs.departmentOptions,
    canDepartments ? { includeInactive: true } : "skip",
  ) as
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
  const departments = outcome?.ok ? outcome.value.items : [];
  const chooseSite = sites.length > 1 || sitesComplete === false;

  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<{
    /** As it was opened, for when a fix takes it off the filtered list. */
    readonly person: SheetPerson;
    readonly date: string | null;
  } | null>(null);
  const [said, setSaid] = useState("");
  const live =
    view.kind === "ready"
      ? view.rows.find((row) => row.employeeId === target?.person.employeeId)
      : undefined;
  // Fixed, and no longer what the list is filtered by: nothing is left here.
  if (open && live === undefined && view.kind === "ready" && !view.updating)
    setOpen(false);

  const name = keepDates(
    isMonth(range)
      ? formatBusinessDate(range.from, locale, { monthOnly: true })
      : periodName({ startDate: range.from, endDate: range.to }, locale, today),
  );
  const turn = (step: number) =>
    setCriteria(writeRange(turnRange(range, step), today));
  const site = sites.find((one) => one.id === criteria.site);
  const scope = [
    name,
    site === undefined ? "" : siteLabel(site),
    departments.find((one) => one.id === criteria.department)?.name ?? "",
    criteria.q === "" ? "" : `“${criteria.q}”`,
  ]
    .filter((part) => part !== "")
    .join(" · ");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <span className="-ml-2 flex items-center max-sm:flex-1">
          <IconButton label={t("earlier")} onClick={() => turn(-1)}>
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          <RangeButton
            name={name}
            range={untilToday(range, today)}
            today={today}
            onChange={(next) =>
              setCriteria(writeRange(chosenRange(next, range, today), today))
            }
          />
          <IconButton
            label={t("later")}
            disabled={turnRange(range, 1).from > today}
            onClick={() => turn(1)}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
        </span>
        {canDownload ? (
          <span className="sm:order-last sm:ml-auto">
            <TimeDownload
              // Overtime and leave may be planned for days to come.
              filter={{ ...range, ...people }}
              scope={scope}
              filtered={Object.keys(people).length > 0}
              shown={
                group === null ? summary?.employees : summary?.groups[group]
              }
              chosen={group !== null}
            />
          </span>
        ) : null}
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          placeholder={t("name")}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, true)}
          className="min-w-36 flex-1 sm:max-w-56"
        />
        {departments.length === 0 ? null : (
          <SelectControl
            id={`${id}-department`}
            label={t("department")}
            value={criteria.department}
            onValueChange={(department) => setCriteria({ department })}
            placeholder={t("allDepartments")}
            emptyLabel={t("allDepartments")}
            options={[
              { value: "", label: t("allDepartments") },
              ...departments.map((one) => ({ value: one.id, label: one.name })),
            ]}
            // As high as the search beside it.
            className="min-h-button min-w-32 flex-1 py-1.5 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate sm:max-w-48"
          />
        )}
        {chooseSite ? (
          <div className="min-w-32 flex-1 sm:max-w-48 [&_button]:min-h-button [&_button]:py-1.5">
            <label htmlFor={`${id}-site`} className="sr-only">
              {t("site")}
            </label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="team-month-site"
              value={criteria.site}
              onChange={(value) => setCriteria({ site: value })}
              placeholder={t("allSites")}
              emptyLabel={t("allSites")}
              allLabel={t("allSites")}
            />
          </div>
        ) : null}
      </div>
      <NumberChoices<SheetGroup | "ALL">
        label={t("show")}
        selected={group ?? "ALL"}
        onSelect={(chosen) =>
          setCriteria({ show: chosen === "ALL" ? "" : chosen.toLowerCase() })
        }
        choices={[
          {
            value: "ALL",
            icon: Users,
            ink: "text-muted",
            count: summary?.employees,
            name: t("groups.ALL"),
          },
          ...SHEET_GROUP_KEYS.map((key) => ({
            value: key,
            ...GROUP_ICON[key],
            count: summary?.groups[key],
            name: t(`groups.${key}`),
          })),
        ]}
      />
      {tooMany ? (
        <p role="status" className="text-sm leading-5 text-muted">
          {t(
            departments.length > 0
              ? "tooManyDepartment"
              : chooseSite
                ? "tooManySite"
                : "tooMany",
          )}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div ref={list} tabIndex={-1} className="outline-none">
        {view.kind === "loading" ? (
          <div
            role="status"
            aria-label={t("loading")}
            className="space-y-4 pt-2"
          >
            {[0, 1, 2, 3, 4, 5].map((line) => (
              <Skeleton key={line} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          <HrPagedState<typeof hrRefs.timeBoard>
            view={view}
            refused={(code) => <HrInlineError code={code} />}
          >
            {(_value, rows) =>
              rows.length === 0 ? (
                <EmptyState
                  compact
                  icon={<CircleCheck />}
                  title={t(
                    group === null &&
                      criteria.q === "" &&
                      criteria.department === ""
                      ? "nobody"
                      : "none",
                  )}
                />
              ) : (
                <MonthRows
                  people={rows}
                  dates={datesOf(range)}
                  today={today}
                  timezone={timezone}
                  group={group}
                  onOpen={(person, date) => {
                    opener.current = document.activeElement;
                    setSaid("");
                    setTarget({
                      person,
                      date: date ?? dayToOpen(person, group),
                    });
                    setOpen(true);
                  }}
                />
              )
            }
          </HrPagedState>
        )}
        <CursorPagination {...paging} label={t("pages")} />
      </div>
      {target === null ? null : (
        <PersonMonth
          open={open}
          onOpenChange={setOpen}
          person={live ?? target.person}
          date={target.date}
          range={range}
          today={today}
          timezone={timezone}
          onDate={(date) => setTarget({ ...target, date })}
          onFixed={() => setSaid(t("fixed", { name: target.person.name }))}
          onClosed={() => {
            const from = opener.current;
            if (from instanceof HTMLElement && from.isConnected) from.focus();
            else list.current?.focus();
          }}
        />
      )}
    </div>
  );
}
