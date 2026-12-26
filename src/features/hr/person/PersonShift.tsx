"use client";

import { useLocale, useTranslations } from "next-intl";

import { FOCUS_TARGET_IDS } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { narrowWeekday, weekdayName, workDaysLabel } from "../format";
import { PlanText } from "../HrShared";
import type { PersonRecord } from "./personData";

const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;

/** The usual week as seven boxes, filled where the person works. */
export function PersonShift({ person }: { readonly person: PersonRecord }) {
  const t = useTranslations("Hr.person");
  const words = useTranslations("Hr.employees");
  const locale = useLocale();
  const { schedule } = person;
  if (schedule === undefined)
    return (
      <p
        id={FOCUS_TARGET_IDS.schedule}
        className="py-2 text-sm leading-6 text-muted"
      >
        {words("noScheduleHint")}
      </p>
    );
  const days = new Set(schedule.workDays.map((day) => (day === 0 ? 7 : day)));
  return (
    <div
      id={FOCUS_TARGET_IDS.schedule}
      className="max-w-md space-y-3 pt-1"
      data-testid="hr-person-shift"
    >
      <ul className="grid grid-cols-7 gap-1.5" aria-label={words("workDays")}>
        {WEEK.map((day) => (
          <li key={day} className="space-y-1 text-center">
            <span
              aria-hidden="true"
              className={cn(
                "block text-xs leading-5",
                days.has(day) ? "font-semibold text-text" : "text-muted",
              )}
            >
              {narrowWeekday(day, locale)}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "block h-7 rounded-md",
                days.has(day)
                  ? "bg-primary"
                  : "border border-dashed border-border-strong",
              )}
            />
            <span className="sr-only">
              {t(days.has(day) ? "works" : "off", {
                day: weekdayName(day, locale),
              })}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm leading-6 text-text tabular-nums">
        <PlanText plan={{ kind: "SCHEDULED", ...schedule }} />
        {" · "}
        {workDaysLabel(schedule.workDays, locale, words("everyDay"))}
      </p>
    </div>
  );
}
