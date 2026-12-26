import {
  ArrowLeftRight,
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  CalendarSync,
  ClockAlert,
  ClockPlus,
  FileText,
  HandCoins,
  House,
  KeyRound,
  MapPin,
  Receipt,
  Thermometer,
  TreePalm,
  type LucideIcon,
} from "lucide-react";
import { useLocale } from "next-intl";

import { EntityAvatar } from "@/components/ui/EntityAvatar";

import { DayStrip, fitsWeek } from "../parts/DayStrip";
import { axisOf, daysBetween } from "../parts/dayLine";
import { HoursBar } from "../parts/HoursBar";
import { keepDates } from "../parts/keepWords";
import { shortName } from "../parts/shortName";
import { TimeBar } from "../parts/TimeBar";
import { addDays } from "../format";
import { ShiftIcon } from "../shifts/ShiftIcon";
import { correctionMarks } from "./correctionMarks";
import type { InboxItem } from "./items";
import type { ItemWords } from "./useItemWords";

const ICON = {
  ACCESS: KeyRound,
  CORRECTION: ClockAlert,
  SICK: Thermometer,
  LEAVE: TreePalm,
  HOME: House,
  OVERTIME: ClockPlus,
  OFFSITE: MapPin,
  HOLIDAY_CHANGE: CalendarDays,
  SHIFT_CHANGE: CalendarSync,
  SHIFT_SWAP: ArrowLeftRight,
  EXPENSE: Receipt,
  ADVANCE: HandCoins,
} as const satisfies Record<string, LucideIcon>;

function iconOf(item: InboxItem): keyof typeof ICON {
  if (item.source === "LEAVE")
    return item.type.endsWith("SICK") ? "SICK" : "LEAVE";
  if (item.source !== "REQUEST") return item.source;
  return item.details.kind === "OFFSITE" && item.details.place === "HOME"
    ? "HOME"
    : item.details.kind;
}

/** The kind of a row at a glance; its words stand beside it. */
export function KindIcon({ item }: { readonly item: InboxItem }) {
  const Icon = ICON[iconOf(item)];
  return <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />;
}

const datesFrom = (from: string, to: string) =>
  Array.from({ length: daysBetween(from, to) + 1 }, (_, index) =>
    addDays(from, index),
  );
const FACT =
  "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-6 font-medium text-text tabular-nums";

/** What is asked for, drawn: days, hours, times, people or money. */
export function ItemPicture({
  item,
  words,
  timezone,
}: {
  readonly item: InboxItem;
  readonly words: ItemWords;
  readonly timezone: string;
}) {
  const locale = useLocale();
  const label = words.picture(item);
  const strip = (from: string, to: string, dates: readonly string[]) =>
    fitsWeek(from, to) ? (
      <DayStrip from={from} dates={dates} locale={locale} label={label} />
    ) : (
      <span className={FACT}>{keepDates(label)}</span>
    );
  if (item.source === "ACCESS")
    return (
      <span className={FACT}>
        <BriefcaseBusiness aria-hidden="true" className="size-[18px]" />
        {item.roleName}
      </span>
    );
  if (item.source === "CORRECTION") {
    const marks = correctionMarks(item, timezone);
    return <TimeBar marks={marks} axis={axisOf(marks)} label={label} />;
  }
  if (item.source === "LEAVE")
    return strip(item.fromDate, item.toDate, item.dates);
  const { details } = item;
  switch (details.kind) {
    case "OVERTIME":
      return item.overtime === null ? null : (
        <HoursBar
          given={item.overtime.approvedMinutes}
          asked={item.overtime.askedMinutes}
          limit={item.overtime.limitMinutes}
          label={label}
        />
      );
    case "OFFSITE":
      return strip(
        details.from,
        details.to,
        datesFrom(details.from, details.to),
      );
    case "SHIFT_SWAP":
      return (
        <span role="img" aria-label={label} className={FACT}>
          <EntityAvatar
            name={item.employee.displayName}
            className="size-6 text-[0.6875rem]"
          />
          <ArrowLeftRight aria-hidden="true" className="size-4 text-muted" />
          <EntityAvatar
            name={item.colleague?.displayName ?? ""}
            className="size-6 text-[0.6875rem]"
          />
          {shortName(item.colleague?.displayName ?? "")}
        </span>
      );
    case "SHIFT_CHANGE":
      return item.shift === null ? null : (
        <span className={FACT}>
          <ShiftIcon
            startTime={item.shift.startTime}
            color={item.shift.color}
            className="size-[18px]"
          />
          {item.shift.name}
          <span className="font-normal text-muted">
            {item.shift.startTime}–{item.shift.endTime}
          </span>
        </span>
      );
    case "HOLIDAY_CHANGE":
      return (
        <span role="img" aria-label={label} className={FACT}>
          {keepDates(words.day(details.holidayDate))}
          <ArrowRight aria-hidden="true" className="size-4 text-muted" />
          {keepDates(words.day(details.substituteDate))}
        </span>
      );
    case "EXPENSE":
    case "ADVANCE":
      return (
        <span className={FACT}>
          <span className="text-base font-semibold">
            {words.money(
              details.kind === "EXPENSE"
                ? details.totalSatang
                : details.amountSatang,
            )}
          </span>
          {item.attachments.slice(0, 5).map((file) => (
            <FileText
              key={file.id}
              aria-hidden="true"
              className="size-4 text-muted"
            />
          ))}
        </span>
      );
  }
}
