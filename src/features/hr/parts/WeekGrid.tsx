"use client";

import { Check, Lock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { memo, useState, type KeyboardEvent } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

import { narrowWeekday } from "../format";
import { dayText } from "../shifts/dates";
import { MarkIcon } from "../shifts/ShiftIcon";
import type {
  RosterAnswer,
  RosterCell,
  RosterDate,
  RosterPerson,
  ShiftRow,
} from "../shifts/types";
import { useMarkText } from "../shifts/useMarkText";
import {
  cellKey,
  closedBy,
  letteringOf,
  letterOf,
  markOf,
  rowNames,
  type CountRow,
  type Lettering,
  type Mark,
  type Selection,
} from "../shifts/weekModel";

/** One button in the grid: row 0 is the dates, column 0 the names. */
type Spot = { readonly row: number; readonly column: number };
const spotKey = ({ row, column }: Spot) => `${row}:${column}`;
const MOVES: Readonly<Record<string, Spot>> = {
  ArrowLeft: { row: 0, column: -1 },
  ArrowRight: { row: 0, column: 1 },
  ArrowUp: { row: -1, column: 0 },
  ArrowDown: { row: 1, column: 0 },
};

/** Arrow keys go between days, Home and End to the ends of a row. */
function move(event: KeyboardEvent<HTMLElement>, spot: Spot, columns: number) {
  const step = MOVES[event.key];
  const next =
    step !== undefined
      ? { row: spot.row + step.row, column: spot.column + step.column }
      : event.key === "Home"
        ? { row: spot.row, column: spot.row === 0 ? 1 : 0 }
        : event.key === "End"
          ? { row: spot.row, column: columns }
          : null;
  if (next === null) return;
  const target = event.currentTarget
    .closest("table")
    ?.querySelector<HTMLElement>(`[data-spot="${spotKey(next)}"]`);
  event.preventDefault();
  target?.focus();
}

const HEAD =
  "h-auto border-b border-border bg-canvas p-0 text-center font-medium";
const BUTTON =
  "relative flex w-full items-center justify-center focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-disabled:cursor-not-allowed";

/**
 * People down, the days of a week across, each day an icon. A tap on a day,
 * a name or a date is reported to the caller, which decides what it means;
 * nothing here is disabled, because a day that cannot be changed says why.
 */
export function WeekGrid({
  answer,
  counts,
  corner,
  week,
  selected,
  busy = false,
  onDay,
  onPerson,
  onDate,
}: {
  readonly answer: RosterAnswer;
  /** People per shift, or null when not everybody is on the page. */
  readonly counts: readonly CountRow[] | null;
  readonly corner: string;
  /** The week in words, for the table's name. */
  readonly week: string;
  readonly selected: Selection;
  readonly busy?: boolean;
  readonly onDay: (person: RosterPerson, cell: RosterCell) => void;
  readonly onPerson: (person: RosterPerson) => void;
  readonly onDate: (date: string) => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  const locale = useLocale();
  const { page: people, dates, shifts } = answer;
  const [focused, setFocused] = useState<Spot>({ row: 1, column: 1 });
  // One tab stop; it stays inside the grid when a page has fewer people.
  const stop =
    focused.row <= people.length ? focused : { row: 1, column: focused.column };
  const names = rowNames(people);
  const lettering = letteringOf(
    people.flatMap((person) =>
      person.cells.map((cell) => markOf(cell, shifts)),
    ),
    shifts,
  );
  const most = Math.max(1, ...(counts ?? []).flatMap((row) => row.days));
  return (
    <Table
      scroll={false}
      aria-busy={busy || undefined}
      // Words only a screen reader hears stay inside the scrolling page.
      className="relative table-fixed border-separate border-spacing-0"
    >
      <caption className="sr-only">
        {t("table", { week })} {t("keyboard")}
      </caption>
      <colgroup>
        <col className="w-[4.5rem] min-[22.5rem]:w-[5.25rem] sm:w-44" />
        {dates.map((day) => (
          <col key={day.date} />
        ))}
      </colgroup>
      {/* The page scrolls, so the dates stop at its edge, past its padding. */}
      <TableHeader
        sticky
        className="-top-3 bg-canvas sm:-top-4 [@media(max-height:30rem)]:top-0"
      >
        <tr>
          <TableHead
            scope="col"
            wrap
            className={cn(HEAD, "py-1 pr-1 text-left text-xs text-muted")}
          >
            {corner}
          </TableHead>
          {dates.map((day, index) => (
            <TableHead
              key={day.date}
              scope="col"
              className={cn(HEAD, day.holidayName && "bg-raised")}
              {...(day.date === answer.today
                ? { "aria-current": "date" as const }
                : {})}
            >
              <DateButton
                day={day}
                today={day.date === answer.today}
                tab={stop.row === 0 && stop.column === index + 1}
                spot={{ row: 0, column: index + 1 }}
                columns={dates.length}
                label={t("dateDays", { date: dayText(day.date, locale) })}
                onFocus={setFocused}
                onPress={() => onDate(day.date)}
              />
            </TableHead>
          ))}
        </tr>
      </TableHeader>
      <TableBody>
        {people.map((person, index) => (
          <PersonRow
            key={person.id}
            person={person}
            shifts={shifts}
            dates={dates}
            row={index + 1}
            stop={stop.row === index + 1 ? stop.column : -1}
            name={names.get(person.id)!.name}
            code={names.get(person.id)!.code}
            lettering={lettering}
            chosen={person.cells
              .map((cell) =>
                selected.has(cellKey(person.id, cell.date)) ? "1" : "0",
              )
              .join("")}
            onFocus={setFocused}
            onDay={onDay}
            onPerson={onPerson}
          />
        ))}
      </TableBody>
      {counts === null || counts.length === 0 ? null : (
        <TableFooter className="border-t-0 bg-transparent">
          {counts.map((row, index) => (
            <tr key={row.key}>
              <TableHead
                scope="row"
                wrap
                className={cn(
                  "h-8 py-0.5 pr-1 pl-0 text-left text-xs font-medium text-text",
                  index === 0 && "pt-1.5",
                )}
              >
                <span className="flex items-center gap-1">
                  <MarkIcon mark={row.mark} className="size-3.5" />
                  <span className="min-w-0 leading-snug">
                    {row.mark.kind === "SHIFT"
                      ? row.mark.shift.name
                      : t("usual")}
                  </span>
                </span>
              </TableHead>
              {row.days.map((count, day) => (
                <TableCell
                  key={dates[day]!.date}
                  className={cn(
                    "h-8 px-0.5 py-0.5 text-center text-xs font-semibold tabular-nums",
                    index === 0 && "pt-1.5",
                    dates[day]!.holidayName && "bg-raised",
                  )}
                >
                  {count === 0 ? (
                    <>
                      <span aria-hidden="true" className="text-muted">
                        –
                      </span>
                      <span className="sr-only">0</span>
                    </>
                  ) : (
                    <span
                      className={cn(
                        "block rounded px-1 py-0.5 text-text",
                        count * 3 > most * 2 ? "bg-data-1/25" : "bg-data-1/10",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </TableCell>
              ))}
            </tr>
          ))}
        </TableFooter>
      )}
    </Table>
  );
}

function DateButton({
  day,
  today,
  tab,
  spot,
  columns,
  label,
  onFocus,
  onPress,
}: {
  readonly day: RosterDate;
  readonly today: boolean;
  readonly tab: boolean;
  readonly spot: Spot;
  readonly columns: number;
  readonly label: string;
  readonly onFocus: (spot: Spot) => void;
  readonly onPress: () => void;
}) {
  const locale = useLocale();
  return (
    <button
      type="button"
      data-spot={spotKey(spot)}
      tabIndex={tab ? 0 : -1}
      aria-label={label}
      title={day.holidayName ?? label}
      onFocus={() => onFocus(spot)}
      onKeyDown={(event) => move(event, spot, columns)}
      onClick={onPress}
      className={cn(BUTTON, "min-h-12 flex-col gap-0.5 py-1 hover:bg-raised")}
    >
      <span className="text-xs leading-none font-medium text-muted">
        {narrowWeekday(day.weekday, locale)}
      </span>
      <span
        className={cn(
          "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-sm leading-none font-semibold text-text tabular-nums",
          today && "bg-primary text-primary-foreground",
        )}
      >
        {Number(day.date.slice(8))}
      </span>
    </button>
  );
}

const PersonRow = memo(function PersonRow({
  person,
  shifts,
  dates,
  row,
  stop,
  name,
  code,
  lettering,
  chosen,
  onFocus,
  onDay,
  onPerson,
}: {
  readonly person: RosterPerson;
  readonly shifts: readonly ShiftRow[];
  readonly dates: readonly RosterDate[];
  readonly row: number;
  /** The column of the grid's one tab stop, or -1 when it is not here. */
  readonly stop: number;
  readonly name: string;
  readonly code: string | undefined;
  readonly lettering: Lettering;
  /** One "1" or "0" per day, so an untouched row does not draw again. */
  readonly chosen: string;
  readonly onFocus: (spot: Spot) => void;
  readonly onDay: (person: RosterPerson, cell: RosterCell) => void;
  readonly onPerson: (person: RosterPerson) => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  const { text, why } = useMarkText();
  const locale = useLocale();
  const columns = dates.length;
  const nameSpot = { row, column: 0 };
  return (
    <TableRow className="hover:bg-transparent">
      <TableHead
        scope="row"
        wrap
        className="h-auto border-b border-border p-0 text-left"
      >
        <button
          type="button"
          data-spot={spotKey(nameSpot)}
          tabIndex={stop === 0 ? 0 : -1}
          aria-label={t("personDays", { name: person.displayName })}
          title={person.displayName}
          onFocus={() => onFocus(nameSpot)}
          onKeyDown={(event) => move(event, nameSpot, columns)}
          onClick={() => onPerson(person)}
          className={cn(
            BUTTON,
            "min-h-11 flex-col items-start justify-center py-1 pr-1 text-left hover:text-link dense:min-h-10",
          )}
        >
          <span className="text-[0.8125rem] leading-snug font-semibold sm:text-sm">
            {name}
          </span>
          {code === undefined ? null : (
            <span className="text-[0.6875rem] leading-snug font-normal text-muted">
              {code}
            </span>
          )}
        </button>
      </TableHead>
      {person.cells.map((cell, index) => {
        const mark = markOf(cell, shifts);
        const reason = why(cell);
        const isChosen = chosen[index] === "1";
        const spot = { row, column: index + 1 };
        // On leave, a holiday or outside the job the reason says it all.
        const alone =
          mark.kind === "NONE" ||
          mark.kind === "LEAVE" ||
          closedBy(cell) === "HOLIDAY"
            ? reason
            : null;
        const spoken = [
          t("cell", {
            name: person.displayName,
            date: dayText(cell.date, locale, "long"),
            value: alone ?? text(mark),
          }),
          ...(reason === null || alone !== null ? [] : [reason]),
        ].join(". ");
        return (
          <TableCell
            key={cell.date}
            className={cn(
              "h-auto border-b border-border p-0",
              dates[index]!.holidayName && "bg-raised",
            )}
          >
            <button
              type="button"
              data-spot={spotKey(spot)}
              tabIndex={stop === spot.column ? 0 : -1}
              aria-label={spoken}
              title={spoken}
              // A day that cannot be chosen is no toggle; a tap explains it.
              {...(closedBy(cell) === null ? { "aria-pressed": isChosen } : {})}
              onFocus={() => onFocus(spot)}
              onKeyDown={(event) => move(event, spot, columns)}
              onClick={() => onDay(person, cell)}
              className={cn(
                BUTTON,
                "min-h-11 hover:bg-raised dense:min-h-10",
                isChosen &&
                  "bg-selected outline-2 -outline-offset-2 outline-link hover:bg-selected",
              )}
            >
              <DayPicture cell={cell} mark={mark} lettering={lettering} />
            </button>
          </TableCell>
        );
      })}
    </TableRow>
  );
});

function DayPicture({
  cell,
  mark,
  lettering,
}: {
  readonly cell: RosterCell;
  readonly mark: Mark;
  readonly lettering: Lettering;
}) {
  const label = letterOf(mark, lettering);
  const Badge =
    cell.lock === "RECORDED"
      ? Check
      : cell.lock === "PERIOD_CLOSED" || cell.lock === "FROZEN"
        ? Lock
        : null;
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "flex max-w-full min-w-0 flex-col items-center gap-0.5",
          Badge !== null && "opacity-55",
        )}
      >
        <MarkIcon mark={mark} className="size-[1.125rem]" />
        {label === null ? null : (
          <span className="line-clamp-2 max-w-full px-px text-[0.625rem] leading-tight font-semibold wrap-anywhere whitespace-normal text-text">
            {label}
          </span>
        )}
      </span>
      {Badge === null ? null : (
        <Badge
          aria-hidden="true"
          strokeWidth={3}
          className="absolute top-1.5 right-[calc(50%-0.875rem)] size-2 text-muted"
        />
      )}
    </>
  );
}
