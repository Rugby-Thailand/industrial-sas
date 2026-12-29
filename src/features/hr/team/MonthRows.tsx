"use client";

import { useLocale, useTranslations } from "next-intl";

import { Table } from "@/components/ui/table";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { dateFormat, intlLocale } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

import {
  inSheetGroup,
  type SheetGroup,
} from "../../../../convex/model/hr/timeStatus";
import { markOf } from "../me/dayMark";
import { MarkIcon } from "../me/MarkIcon";
import { useMarkWords } from "../me/useMarkWords";
import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import { MonthStrip, StripDates, startsWeek } from "./MonthStrip";
import {
  TOTALS,
  useTotals,
  type SheetDay,
  type SheetPerson,
} from "./sheetMarks";

/** Wide enough for a picture a day beside the menu. */
const WIDE = "(min-width: 72rem)";

interface Rows {
  readonly people: readonly SheetPerson[];
  readonly dates: readonly string[];
  readonly today: string;
  readonly timezone: string;
  readonly group: SheetGroup | null;
  /** A day, or null for the one that matters most. */
  readonly onOpen: (person: SheetPerson, date: string | null) => void;
}

/** A row a person: pictures on a wide screen, a thin strip on a small one. */
export function MonthRows(props: Rows) {
  return useMediaQuery(WIDE) ? (
    <MonthTable {...props} />
  ) : (
    <MonthStrips {...props} />
  );
}

const daysByDate = (person: SheetPerson): ReadonlyMap<string, SheetDay> =>
  new Map(person.days.map((day) => [day.date, day]));
const isDimmed = (day: SheetDay | undefined, group: SheetGroup | null) =>
  group !== null && day !== undefined && !inSheetGroup(day, group);

function MonthTable({ people, dates, today, timezone, group, onOpen }: Rows) {
  const t = useTranslations("Hr.timeSheet");
  const locale = useLocale();
  const wordsOf = useMarkWords(timezone);
  const totalsOf = useTotals(timezone);
  const letter = dateFormat(intlLocale(locale), {
    weekday: "narrow",
    timeZone: "UTC",
  });
  const names = dates.map((date) => shortDate(date, locale, { weekday: true }));
  const week = (date: string, index: number) =>
    index > 0 && startsWeek(date) && "border-l border-border";
  return (
    <Table scroll={false} className="table-fixed border-collapse">
      <caption className="sr-only">{t("table")}</caption>
      <colgroup>
        <col className="w-36" />
        {dates.map((date) => (
          <col key={date} />
        ))}
        {TOTALS.map(({ key }) => (
          <col key={key} className={key === "OVERTIME" ? "w-14" : "w-9"} />
        ))}
      </colgroup>
      <thead>
        <tr className="border-b border-border">
          <th scope="col" className="text-left">
            <span className="sr-only">{t("name")}</span>
          </th>
          {dates.map((date, index) => (
            <th
              key={date}
              scope="col"
              aria-label={names[index]}
              className={cn(
                "pb-1 text-center text-xs leading-4 font-normal text-muted tabular-nums",
                week(date, index),
                date === today && "font-semibold text-link",
              )}
            >
              <span className="block text-[0.6875rem]">
                {letter.format(new Date(`${date}T00:00:00Z`))}
              </span>
              {Number(date.slice(8))}
            </th>
          ))}
          {TOTALS.map(({ key, icon: Icon, ink }) => (
            <th
              key={key}
              scope="col"
              title={t(`totals.${key}`)}
              aria-label={t(`totals.${key}`)}
              className="pb-1 align-bottom"
            >
              <Icon aria-hidden="true" className={cn("ml-auto size-4", ink)} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {people.map((person) => {
          const days = daysByDate(person);
          return (
            <tr
              key={person.employeeId}
              data-testid="month-person"
              className="border-b border-border/60 hover:bg-raised/60"
            >
              <th scope="row" className="text-left font-medium">
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={person.name}
                  title={person.name}
                  onClick={() => onOpen(person, null)}
                  className="block min-h-9 w-full truncate rounded text-left text-text focus-ring hover:text-link"
                >
                  {shortName(person.name)}
                </button>
              </th>
              {dates.map((date, index) => {
                const day = days.get(date);
                const mark = day === undefined ? null : markOf(day);
                const label =
                  day === undefined ? "" : `${names[index]} · ${wordsOf(day)}`;
                return (
                  <td key={date} className={cn("p-0", week(date, index))}>
                    {day === undefined ? null : (
                      // The name takes the Tab key; its days are inside.
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={label}
                        title={label}
                        data-date={date}
                        onClick={() => onOpen(person, date)}
                        className={cn(
                          "flex h-9 w-full items-center justify-center rounded focus-ring hover:bg-selected",
                          isDimmed(day, group) && "opacity-30",
                        )}
                      >
                        {mark === null ? null : <MarkIcon mark={mark} />}
                      </button>
                    )}
                  </td>
                );
              })}
              {totalsOf(person).map(({ key, text, spoken }) => (
                <td
                  key={key}
                  aria-label={spoken}
                  className="text-right font-semibold text-text tabular-nums"
                >
                  {text}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

const STRIP_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 sm:grid-cols-[10rem_minmax(0,1fr)_9rem]";

function MonthStrips({ people, dates, timezone, group, onOpen }: Rows) {
  const t = useTranslations("Hr.timeSheet");
  const totalsOf = useTotals(timezone);
  return (
    <div>
      <div className={STRIP_GRID}>
        <StripDates
          dates={dates}
          className="col-span-full sm:col-span-1 sm:col-start-2"
        />
      </div>
      <ul aria-label={t("table")}>
        {people.map((person) => {
          const days = daysByDate(person);
          const totals = totalsOf(person).filter(({ text }) => text !== null);
          return (
            <li
              key={person.employeeId}
              data-testid="month-person"
              className="border-b border-border/60"
            >
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={[
                  person.name,
                  ...totals.map(({ spoken }) => spoken),
                ].join(", ")}
                onClick={() => onOpen(person, null)}
                className={cn(
                  STRIP_GRID,
                  "w-full items-center gap-y-0.5 rounded py-1.5 text-left focus-ring hover:bg-raised/60",
                )}
              >
                <span className="truncate text-sm leading-6 font-medium text-text">
                  {shortName(person.name)}
                </span>
                <span className="flex items-center justify-end gap-x-2.5 text-[0.8125rem] leading-6 font-semibold text-text tabular-nums sm:order-last">
                  {totals.map(({ key, icon: Icon, ink, text }) => (
                    <span key={key} className="flex items-center gap-1">
                      <Icon aria-hidden="true" className={cn("size-4", ink)} />
                      {text}
                    </span>
                  ))}
                </span>
                <MonthStrip
                  dates={dates}
                  markOn={(date) => {
                    const day = days.get(date);
                    return day === undefined ? null : markOf(day);
                  }}
                  dimmed={(date) => isDimmed(days.get(date), group)}
                  className="col-span-full sm:col-span-1"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
