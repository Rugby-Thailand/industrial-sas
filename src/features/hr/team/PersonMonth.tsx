"use client";

import { ChevronRight, CircleCheck, PencilLine } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { Link, useRouter } from "@/i18n/navigation";
import { hrDayPath, hrReviewPath } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";

import {
  inSheetGroup,
  type SheetGroup,
} from "../../../../convex/model/hr/timeStatus";
import type { FilterRange } from "../HrFilterRange";
import { DaySummary } from "../me/DaySummary";
import { markOf } from "../me/dayMark";
import { MarkCounts } from "../me/MarkCounts";
import { MarkIcon } from "../me/MarkIcon";
import { useMarkWords } from "../me/useMarkWords";
import { MonthGrid, type MonthDay } from "../parts/MonthGrid";
import { shortDate } from "../parts/shortDate";
import type { SheetDay, SheetPerson } from "./sheetMarks";
import { TimeFix } from "./TimeFix";

/** The last day of the kind that is looked for, or to fix, or at all. */
export const dayToOpen = (
  { days }: Pick<SheetPerson, "days">,
  group: SheetGroup | null,
): string | null =>
  (group === null
    ? undefined
    : days.filter((day) => inSheetGroup(day, group)).at(-1)?.date) ??
  days.filter((day) => markOf(day) === "FIX").at(-1)?.date ??
  days.at(-1)?.date ??
  null;

/** One person's days, and one of them with its times; Back closes it. */
export function PersonMonth({
  open,
  onOpenChange,
  person,
  date,
  range,
  today,
  timezone,
  onDate,
  onFixed,
  onClosed,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly person: SheetPerson;
  readonly date: string | null;
  readonly range: FilterRange;
  readonly today: string;
  readonly timezone: string;
  readonly onDate: (date: string) => void;
  readonly onFixed: () => void;
  /** Puts the keyboard back where it was on the page. */
  readonly onClosed: () => void;
}) {
  const t = useTranslations("Hr.timeSheet");
  const locale = useLocale();
  const wordsOf = useMarkWords(timezone);
  const router = useRouter();
  const completion = useRef<SheetCompletionHandle | null>(null);
  const day = person.days.find((one) => one.date === date);
  const days = new Map<string, MonthDay>(
    person.days.map((one) => {
      const mark = markOf(one);
      return [
        one.date,
        {
          label: `${shortDate(one.date, locale, { weekday: true })} · ${wordsOf(one)}`,
          quiet: one.plan.kind !== "SCHEDULED" && one.startAt === null,
          mark: mark === null ? null : <MarkIcon mark={mark} />,
        },
      ];
    }),
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange} completionRef={completion}>
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("close")}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <SheetHeader className="shrink-0 pr-14">
          <SheetTitle>{person.name}</SheetTitle>
          <p className="text-xs leading-4 text-muted">
            {[person.code, person.departmentName, person.siteCode]
              .filter((part) => part)
              .join(" · ")}
          </p>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-6">
          <MarkCounts
            days={person.days}
            workedMinutes={person.totals.workedMinutes}
            timezone={timezone}
          />
          <MonthGrid
            {...range}
            today={today}
            locale={locale}
            label={person.name}
            days={days}
            selected={date}
            // A fix that is being written asks before it is lost.
            onSelect={(next) => guardedNavigate(() => onDate(next))}
          />
          {day === undefined ? null : (
            <OpenedDay
              key={day.date}
              person={person}
              day={day}
              timezone={timezone}
              onFixed={onFixed}
              onLeave={(href) =>
                completion.current?.complete(() => router.push(href))
              }
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function OpenedDay({
  person,
  day,
  timezone,
  onFixed,
  onLeave,
}: {
  readonly person: SheetPerson;
  readonly day: SheetDay;
  readonly timezone: string;
  readonly onFixed: () => void;
  readonly onLeave: (href: string) => void;
}) {
  const t = useTranslations("Hr.timeSheet");
  const team = useTranslations("Hr.team");
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState(false);
  const mark = markOf(day);
  // Nobody settles their own time, and a closed period stays as it is.
  const decides = !person.own && !day.closed;
  const canFix = decides && mark === "FIX";
  const toCheck = decides && mark === "WAITING";
  const href = person.own
    ? hrDayPath(day.date)
    : hrReviewPath({ employeeId: person.employeeId, date: day.date });
  return (
    <div className="space-y-2 border-t border-border/60 pt-3">
      <DaySummary
        day={day}
        timezone={timezone}
        action={
          canFix && !fixing ? (
            <Button type="button" onClick={() => setFixing(true)}>
              <PencilLine aria-hidden="true" />
              {t(day.startAt === null ? "addTimes" : "addEnd")}
            </Button>
          ) : null
        }
      />
      {canFix && fixing ? (
        <TimeFix
          person={person}
          day={day}
          timezone={timezone}
          onClose={() => setFixing(false)}
          onFixed={() => {
            setFixing(false);
            setFixed(true);
            onFixed();
          }}
        />
      ) : null}
      <p role="status" className="empty:hidden">
        {fixed ? (
          <span className="flex items-center gap-1.5 text-sm leading-6 text-text">
            <CircleCheck aria-hidden="true" className="size-4 text-success" />
            {team("fixed", { name: person.name })}
          </span>
        ) : null}
      </p>
      <Button
        asChild
        variant={toCheck ? "default" : "ghost"}
        className={toCheck ? undefined : "-mx-3 text-link"}
      >
        <Link
          href={href}
          prefetch={false}
          onNavigate={(event) => {
            event.preventDefault();
            onLeave(href);
          }}
        >
          {t(toCheck ? "check" : "details")}
          <ChevronRight aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
