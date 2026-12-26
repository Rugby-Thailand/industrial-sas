"use client";

import { CalendarSearch, CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams } from "@/lib/deepLink";
import { HR_CODES, pastDaysPath, readPastDays } from "@/lib/navigation";

import { TIME_GROUPS } from "../../../../convex/model/hr/timeStatus";
import { useHrListCriteria } from "../HrListCriteria";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError, useHrBack } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { ReviewGate, useReviewsTime } from "../ReviewGate";
import { axisOf, dayMarks } from "../parts/dayLine";
import {
  COUNTED_GROUPS,
  GroupNumbers,
  StatusBar,
  type CountedGroup,
} from "../parts/StatusBar";
import { TimeAxis } from "../parts/TimeBar";
import { PastDays } from "./PastDays";
import { LINE_GRID, TeamRow } from "./TeamRow";
import type { TeamPerson } from "./types";

const CRITERIA = { group: "", site: "" } as const;
const isCounted = (value: string): value is CountedGroup =>
  (COUNTED_GROUPS as readonly string[]).includes(value);
const byGroup = (left: TeamPerson, right: TeamPerson) =>
  TIME_GROUPS.indexOf(left.group) - TIME_GROUPS.indexOf(right.group);

/**
 * Where everybody is now, with what is still open on top; `?view=days` lists
 * the days gone by.
 */
export function TeamTodayScreen() {
  const t = useTranslations("Hr.team");
  const back = useHrBack();
  const past = readPastDays(useQueryParams());
  const access = useHrAccess();
  const id = useId();
  const reviews = useReviewsTime() === true;
  const allowed =
    access.status === "READY" && access.timezoneSupported && reviews;
  // HR sees everybody at their sites, a lead sees who reports to them.
  const everybody = access.permissions.includes(HR_CODES.requests);
  const [criteria, setCriteria, entry] = useHrListCriteria(CRITERIA, "team");
  const site = criteria.site === "" ? {} : { warehouseId: criteria.site };
  const answer = useHrQuery(
    hrRefs.teamGroups,
    allowed && !past ? site : "skip",
  );
  const counts = answer?.ok && answer.value.ok ? answer.value : undefined;
  return (
    <>
      <PageHeader
        compact
        title={t(past ? "past.title" : everybody ? "titleEverybody" : "title")}
        {...back}
      >
        {allowed && (everybody || past) && access.sites.length > 1 ? (
          <div className="w-40">
            <Label htmlFor={`${id}-site`} className="sr-only">
              {t("site")}
            </Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="team-site"
              value={criteria.site}
              onChange={(value) => setCriteria({ site: value })}
              placeholder={t("allSites")}
              emptyLabel={t("allSites")}
              allLabel={t("allSites")}
            />
          </div>
        ) : null}
        {counts ? (
          <span className="text-sm text-muted tabular-nums">
            {t("people", { count: counts.total })}
          </span>
        ) : null}
        {allowed && !past ? (
          <IconButton label={t("past.title")} asChild>
            <Link href={pastDaysPath}>
              <CalendarSearch aria-hidden="true" />
            </Link>
          </IconButton>
        ) : null}
      </PageHeader>
      <ReviewGate>
        {past ? (
          <PastDays site={criteria.site} />
        ) : (
          <TeamToday
            key={criteria.site}
            group={isCounted(criteria.group) ? criteria.group : "ALL"}
            site={site}
            entry={entry}
            total={counts?.total}
            groups={counts?.groups ?? null}
            onGroup={(group) =>
              setCriteria({ group: group === "ALL" ? "" : group })
            }
          />
        )}
      </ReviewGate>
    </>
  );
}

function TeamToday({
  group,
  site,
  entry,
  total,
  groups,
  onGroup,
}: {
  readonly group: CountedGroup | "ALL";
  readonly site: { readonly warehouseId?: string };
  readonly entry: string | null;
  readonly total: number | undefined;
  readonly groups: Parameters<typeof GroupNumbers>[0]["counts"];
  readonly onGroup: (group: CountedGroup | "ALL") => void;
}) {
  const t = useTranslations("Hr.team");
  const [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const all = group === "ALL";
  // Problems have a list of their own, so a page of others never hides one.
  const open = useHrPagedQuery(
    hrRefs.teamPage,
    all ? { ...site, part: "FIX" } : "skip",
    "team-open",
    entry,
    true,
  );
  const rest = useHrPagedQuery(
    hrRefs.teamPage,
    { ...site, part: all ? "REST" : group },
    "team",
    entry,
    true,
  );
  const lists = all ? [open, rest] : [rest];
  const loading = lists.some(({ view }) => view.kind === "loading");
  const ready = lists.flatMap(({ view }) =>
    view.kind === "ready" ? [view] : [],
  );
  const rows = ready.flatMap((view) => view.rows);
  const axis = axisOf(
    ready.flatMap(({ value }) =>
      value.page.flatMap((person) =>
        person.days.flatMap((day) => dayMarks(day, value.timezone, value.now)),
      ),
    ),
  );
  const error = (code: string) => <HrInlineError code={code} />;
  return (
    <div className="max-w-5xl space-y-3">
      {groups === null ? null : <StatusBar counts={groups} />}
      <GroupNumbers
        counts={groups}
        total={total}
        selected={group}
        onSelect={onGroup}
      />
      <p role="status" className="sr-only">
        {said}
      </p>
      <div ref={list} tabIndex={-1} className="outline-none">
        {loading ? (
          <div
            role="status"
            aria-label={t("loading")}
            className="space-y-4 pt-5"
          >
            {[0, 1, 2, 3].map((line) => (
              <Skeleton key={line} className="h-9 w-full" />
            ))}
          </div>
        ) : (
          <>
            {rows.length > 0 ? (
              <div className={LINE_GRID} aria-hidden="true">
                <TimeAxis
                  axis={axis}
                  className="col-span-full sm:col-span-1 sm:col-start-2"
                />
              </div>
            ) : null}
            {lists.map(({ view, paging }, index) => (
              <div key={all && index === 0 ? "open" : "rest"}>
                <HrPagedState view={view} refused={error}>
                  {(value) => (
                    <ul>
                      {(all && index === 1
                        ? [...value.page].sort(byGroup)
                        : value.page
                      ).map((person) => (
                        <TeamRow
                          key={person.employeeId}
                          person={person}
                          axis={axis}
                          today={value.today}
                          now={value.now}
                          timezone={value.timezone}
                          onFixed={(name) => {
                            setSaid(t("fixed", { name }));
                            list.current?.focus();
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </HrPagedState>
                <CursorPagination {...paging} label={t("pages")} />
              </div>
            ))}
            {rows.length === 0 && ready.length === lists.length ? (
              <EmptyState
                compact
                icon={<CircleCheck />}
                title={t(all ? "nobody" : "none")}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
