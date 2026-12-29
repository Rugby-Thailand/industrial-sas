"use client";

import { ArrowRight, PencilLine } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";

import { IconButton } from "@/components/ui/IconButton";
import { Link } from "@/i18n/navigation";
import { hrReviewPath, ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { dayMarks, minuteOf, type LineAxis } from "../parts/dayLine";
import { shortName } from "../parts/shortName";
import { TimeBar } from "../parts/TimeBar";
import { useDayWords } from "../parts/useDayWords";
import { fixHref } from "../requests/look";
import { TimeFix } from "./TimeFix";
import type { TeamDay, TeamLine, TeamPerson } from "./types";
import { useRemind } from "./useRemind";
import { useTeamStatus } from "./useTeamStatus";

/** Name, bar, status and one action; the bar goes under them on a phone. */
export const LINE_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto_2.5rem] items-center gap-x-2 sm:grid-cols-[9rem_minmax(0,1fr)_11.5rem_2.5rem] sm:gap-x-3";

/** Drawn as high as its line; the tap area reaches past it. */
const ICON = "min-h-8";

interface Moment {
  readonly axis: LineAxis;
  readonly today: string;
  readonly now: number;
  readonly timezone: string;
}

/** What a lead can do about one day, or null. */
function actionOf({
  person,
  day,
}: TeamLine): "FIX" | "REMIND" | { readonly href: string } | null {
  const has = (chip: TeamDay["chips"][number]) => day.chips.includes(chip);
  // Nobody decides on their own time, but they can ask for a missing one.
  if (person.own)
    return has("MISSING_END") || has("MISSING_RECORD")
      ? { href: fixHref(day.date) }
      : null;
  if (day.waiting?.kind === "LEAVE")
    return day.waiting.requestId === undefined
      ? null
      : {
          href: `${ROUTES.hrLeaveReview}/${encodeURIComponent(day.waiting.requestId)}`,
        };
  if (has("MISSING_END") || has("MISSING_RECORD")) return "FIX";
  if (has("NOT_CLOCKED_IN")) return day.canRemind ? "REMIND" : null;
  return day.group === "FIX"
    ? { href: hrReviewPath({ employeeId: person.employeeId, date: day.date }) }
    : null;
}

export function TeamRow({
  person,
  onFixed,
  onReminded,
  ...moment
}: Moment & {
  readonly person: TeamPerson;
  readonly onFixed: (name: string) => void;
  readonly onReminded: () => void;
}) {
  const t = useTranslations("Hr.team");
  const [unfolded, setUnfolded] = useState(false);
  const [now, ...earlier] = person.days;
  // Where somebody is now comes first. Several earlier days stay one line
  // until somebody wants them.
  const folded = !unfolded && earlier.length > 1 ? earlier.length : 0;
  const shown = folded === 0 ? person.days : now === undefined ? [] : [now];
  return (
    <li className="py-0.5">
      {shown.map((day, index) => (
        <TeamDayLine
          key={day.date}
          person={person}
          day={day}
          first={index === 0}
          onFixed={() => onFixed(person.name)}
          onReminded={onReminded}
          {...moment}
        />
      ))}
      {folded === 0 ? null : (
        <div className={LINE_GRID}>
          <button
            type="button"
            onClick={() => setUnfolded(true)}
            className="col-start-2 flex min-h-8 items-center rounded text-[0.8125rem] font-medium text-link focus-ring hover:underline sm:col-start-3"
          >
            {t("moreDays", { count: folded })}
          </button>
        </div>
      )}
    </li>
  );
}

function TeamDayLine({
  person,
  day,
  first,
  axis,
  today,
  now,
  timezone,
  onFixed,
  onReminded,
}: Moment &
  TeamLine & {
    readonly first: boolean;
    readonly onFixed: () => void;
    readonly onReminded: () => void;
  }) {
  const t = useTranslations("Hr.team");
  const id = useId();
  const words = useDayWords(timezone);
  const status = useTeamStatus(today, timezone)(day);
  const name = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const remind = useRemind({ person, day }, () => {
    name.current?.focus();
    onReminded();
  });
  const action = actionOf({ person, day });
  const exact = words.exact(day);
  const current = minuteOf(now, day.date, timezone);
  const Icon = status.icon;
  let control: ReactNode = null;
  if (action === "FIX")
    control = (
      <IconButton
        label={t(day.startAt === null ? "addTimes" : "addEnd", {
          name: person.name,
        })}
        aria-expanded={fixing}
        aria-controls={`${id}-fix`}
        className={ICON}
        onClick={() => setFixing((value) => !value)}
      >
        <PencilLine className="text-link" />
      </IconButton>
    );
  else if (action === "REMIND") control = remind.button;
  else if (action !== null)
    control = (
      <IconButton
        label={t("open", { name: person.name })}
        className={ICON}
        asChild
      >
        <Link href={action.href}>
          <ArrowRight className="text-link" />
        </Link>
      </IconButton>
    );
  return (
    <div
      className={cn(LINE_GRID, "gap-y-0")}
      data-testid="team-line"
      data-group={day.group}
    >
      <button
        ref={name}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-exact`}
        aria-label={first ? person.name : `${person.name}, ${status.text}`}
        onClick={() => setOpen((value) => !value)}
        className="relative min-h-8 min-w-0 rounded text-left text-sm leading-5 font-medium text-text focus-ring"
      >
        {first ? shortName(person.name) : null}
      </button>
      <div className="order-last col-span-full pb-1 sm:order-none sm:col-span-1 sm:pb-0">
        <TimeBar
          marks={dayMarks(day, timezone, now)}
          axis={axis}
          now={
            day.date === today || day.chips.includes("WORKING") ? current : null
          }
          label={exact}
        />
      </div>
      <span className="flex items-center justify-end gap-1.5 text-right text-[0.8125rem] leading-5 text-text sm:justify-start sm:text-left">
        <Icon
          aria-hidden="true"
          className={cn("size-4 shrink-0", status.ink)}
        />
        {status.text}
      </span>
      <span className="flex min-h-8 items-center justify-end">{control}</span>
      <div
        id={`${id}-exact`}
        hidden={!open}
        className="order-last col-span-full pb-2 text-xs leading-5 text-muted"
      >
        <span className="font-medium text-text">{person.name}</span>{" "}
        {[person.code, person.departmentName, exact]
          .filter((part) => part)
          .join(" · ")}
      </div>
      <div id={`${id}-fix`} className="order-last col-span-full empty:hidden">
        {fixing && action === "FIX" ? (
          <TimeFix
            person={person}
            day={day}
            timezone={timezone}
            onClose={() => setFixing(false)}
            onFixed={() => {
              setFixing(false);
              onFixed();
            }}
          />
        ) : (
          remind.feedback
        )}
      </div>
    </div>
  );
}
