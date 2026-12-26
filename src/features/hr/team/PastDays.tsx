"use client";

import { CalendarRange, CircleCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { SheetTrigger } from "@/components/ui/sheet";
import { hrRefs } from "@/lib/convex/hrApi";
import { hrReviewPath } from "@/lib/navigation";

import { addDays, formatBusinessDate } from "../format";
import {
  filterRangeIssue,
  HrFilterRange,
  type FilterRange,
} from "../HrFilterRange";
import { HrFilterSheet } from "../HrFilterSheet";
import { useHrListCriteria } from "../HrListCriteria";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "../HrPagedList";
import { DayStatusBadge, HrInlineError } from "../HrShared";
import { keepDates } from "../parts/keepWords";
import { shortDate } from "../parts/shortDate";
import { periodName } from "../periods/month";

/** Named as in links to the older review page, which lead here. */
const CRITERIA = { tab: "", from: "", to: "", q: "" } as const;
const DEFAULT_DAYS = 14;

/** A code is not cut at its dash; for drawing only, as in `keepWords.ts`. */
const wholeCode = (code: string) => code.replaceAll("-", "-\u2060");

/**
 * Days gone by of the people one looks after: the ones that still need a
 * decision, and the ones that have one, to look at again. The two weeks before
 * today unless other days are asked for: today itself is on Team today, where
 * somebody still at work lacks nothing.
 */
export function PastDays({ site }: { readonly site: string }) {
  const t = useTranslations("Hr.team.past");
  const locale = useLocale();
  const id = useId();
  const { today = "", sites } = useHrAccess();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    CRITERIA,
    "team-past",
  );
  const asked = { from: criteria.from, to: criteria.to };
  const range =
    filterRangeIssue(asked, today) === undefined
      ? asked
      : { from: addDays(today, -DEFAULT_DAYS), to: addDays(today, -1) };
  const certified = criteria.tab.toLowerCase() === "certified";
  const { view, paging } = useHrPagedQuery(
    hrRefs.queuePage,
    {
      ...range,
      tab: certified ? "CERTIFIED" : "OPEN",
      ...(site === "" ? {} : { warehouseId: site }),
      ...(criteria.q === "" ? {} : { search: criteria.q }),
    },
    "team-past",
    entry,
    true,
  );
  /** The year only where it is another one. */
  const dateOf = (date: string) =>
    keepDates(
      date.slice(0, 4) === today.slice(0, 4)
        ? shortDate(date, locale, { weekday: true })
        : formatBusinessDate(date, locale, { weekday: true, short: true }),
    );
  return (
    <div className="max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={t("view")}
          value={certified ? "certified" : ""}
          onValueChange={(tab) => setCriteria({ tab })}
          options={[
            { value: "", label: t("open") },
            { value: "certified", label: t("certified") },
          ]}
        />
        <RangeButton
          range={range}
          today={today}
          onChange={(next) => setCriteria(next)}
        />
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, true)}
          className="min-w-44 flex-1 sm:max-w-64"
        />
      </div>
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, people) =>
          people.length === 0 ? (
            <EmptyState
              compact
              icon={<CircleCheck />}
              title={t(certified ? "noneCertified" : "noneOpen")}
            />
          ) : (
            <RowList flush aria-label={t(certified ? "certified" : "open")}>
              {people.flatMap((person) =>
                person.items.map((day) => (
                  <ListRow
                    key={`${person.employeeId}:${day.businessDate}`}
                    href={hrReviewPath({
                      employeeId: person.employeeId,
                      date: day.businessDate,
                    })}
                    prefetch={false}
                    leading={
                      <EntityAvatar name={person.employeeName} size="sm" />
                    }
                    title={person.employeeName}
                    facts={[
                      dateOf(day.businessDate),
                      wholeCode(person.employeeCode),
                      ...(sites.length > 1 ? [person.siteCode] : []),
                    ].join(" · ")}
                    status={
                      <DayStatusBadge
                        status={day.status}
                        issue={day.issue}
                        disposition={day.disposition}
                      />
                    }
                  />
                )),
              )}
            </RowList>
          )
        }
      </HrPagedState>
      <CursorPagination {...paging} label={t("pages")} />
    </div>
  );
}

/** The days shown, by name; the button opens the choice of other days. */
function RangeButton({
  range,
  today,
  onChange,
}: {
  readonly range: FilterRange;
  readonly today: string;
  readonly onChange: (range: FilterRange) => void;
}) {
  const t = useTranslations("Hr.team.past");
  const locale = useLocale();
  const id = useId();
  const focus = useRef(`${id}-from`);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  return (
    <HrFilterSheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(range);
        setOpen(next);
      }}
      title={t("range")}
      focus={focus}
      trigger={
        <SheetTrigger asChild>
          <Button type="button" variant="ghost">
            <CalendarRange aria-hidden="true" />
            <span className="sr-only">{t("range")} </span>
            {periodName(
              { startDate: range.from, endDate: range.to },
              locale,
              today,
            )}
          </Button>
        </SheetTrigger>
      }
      onApply={() => onChange({ from: draft.from, to: draft.to })}
      applyDisabled={filterRangeIssue(draft, today) !== undefined}
    >
      <HrFilterRange
        id={id}
        {...draft}
        max={today}
        onChange={setDraft}
        onPreset={setDraft}
      />
    </HrFilterSheet>
  );
}
