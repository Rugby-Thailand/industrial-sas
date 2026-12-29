"use client";

import { useLocale, useTranslations } from "next-intl";
import { roleLabel } from "@/features/access";
import { dateFormat, intlLocale } from "@/lib/dateFormat";

import { businessDateIn, formatTime } from "../format";
import { daysBetween } from "../parts/dayLine";
import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import { changedTimes } from "./correctionMarks";
import { verbsOf, type InboxItem, type ItemOf } from "./items";

const HOUR_MS = 3_600_000;
const FEW = 2;

/** Both languages write these the same way. */
const dated = (what: string, date: string) => `${what} ${date}`;
const between = (from: string, to: string) => `${from}–${to}`;
export const quote = (text: string) => `“${text}”`;
/** `26 – 28 ธ.ค.`: the month once when both days are in it. */
export const shortDates = (from: string, to: string, locale: string) =>
  from === to
    ? shortDate(from, locale)
    : `${
        from.slice(0, 7) === to.slice(0, 7)
          ? String(Number(from.slice(8)))
          : shortDate(from, locale)
      } – ${shortDate(to, locale)}`;

/** A row in words: short beside the picture, and in full for whoever asks. */
export function useItemWords({
  timezone,
  today,
  now,
}: {
  readonly timezone: string;
  readonly today: string;
  readonly now: number;
}) {
  const t = useTranslations("Hr.approvals");
  const types = useTranslations("Hr.leave.types");
  const access = useTranslations("Access");
  const locale = useLocale();
  const number = (value: number, digits = 1) =>
    new Intl.NumberFormat(intlLocale(locale), {
      maximumFractionDigits: digits,
    }).format(value);
  const hours = (minutes: number) => number(minutes / 60);
  const time = (instant: number) => formatTime(instant, locale, timezone);
  const day = (date: string) => shortDate(date, locale, { weekday: true });
  const days = (from: string, to: string) =>
    from === to ? day(from) : shortDates(from, to, locale);
  /** Two days apart are named; more days are said from first to last. */
  const leaveDays = (dates: readonly string[], from: string, to: string) =>
    dates.length === FEW && daysBetween(dates[0]!, dates[1]!) > 1
      ? t("twoDays", {
          first:
            dates[0]!.slice(0, 7) === dates[1]!.slice(0, 7)
              ? String(Number(dates[0]!.slice(8)))
              : shortDate(dates[0]!, locale),
          second: shortDate(dates[1]!, locale),
        })
      : days(from, to);
  const month = (value: string) =>
    dateFormat(intlLocale(locale), {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${value}-01T00:00:00Z`));
  const money = (satang: number) =>
    new Intl.NumberFormat(intlLocale(locale), {
      style: "currency",
      currency: "THB",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: satang % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(satang / 100);
  /** The time alone today, and the day with it before that. */
  const when = (instant: number) =>
    businessDateIn(instant, timezone) === today
      ? time(instant)
      : `${shortDate(businessDateIn(instant, timezone), locale)} ${time(instant)}`;

  const role = (item: ItemOf<"ACCESS">) =>
    item.role === null ? "" : roleLabel(item.role, access);
  /** Whose row it is: the person, or the role a change is for. */
  const person = (item: InboxItem) =>
    item.source === "ACCESS"
      ? (item.targetName ?? role(item))
      : item.employee.displayName;
  /** The same in a tight row. Only the name of a person is shortened. */
  const shortPerson = (item: InboxItem) =>
    item.source === "ACCESS" && item.targetName === null
      ? role(item)
      : shortName(person(item));

  const requestKind = (item: ItemOf<"REQUEST">) => {
    const { details } = item;
    switch (details.kind) {
      case "OVERTIME":
      case "SHIFT_SWAP":
        return dated(t(`kinds.${details.kind}`), day(details.date));
      case "OFFSITE":
        return dated(
          t(details.place === "HOME" ? "kinds.HOME" : "kinds.OFFSITE"),
          days(details.from, details.to),
        );
      case "SHIFT_CHANGE":
        return dated(t("kinds.SHIFT_CHANGE"), days(details.from, details.to));
      default:
        // The days are in the picture, and money has none that matters here.
        return t(`kinds.${details.kind}`);
    }
  };
  const title = (item: InboxItem): string => {
    const what =
      item.source === "ACCESS"
        ? t(`kinds.${item.kind}`)
        : item.source === "CORRECTION"
          ? dated(t("kinds.CORRECTION"), day(item.businessDate))
          : item.source === "LEAVE"
            ? dated(
                types(item.type),
                leaveDays(item.dates, item.fromDate, item.toDate),
              )
            : requestKind(item);
    return verbsOf(item) === "CANCELLATION" ? t("cancelling", { what }) : what;
  };

  const overtime = (
    week: NonNullable<ItemOf<"REQUEST">["overtime"]>,
    spoken = false,
  ) => {
    const inWeek = daysBetween(week.weekFrom, today);
    const facts = {
      given: hours(week.approvedMinutes),
      asked: hours(week.askedMinutes),
      limit: hours(week.limitMinutes),
      when:
        inWeek >= 0 && inWeek < 7
          ? t("hours.thisWeek")
          : t("hours.weekOf", { date: shortDate(week.weekFrom, locale) }),
    };
    const over = week.approvedMinutes + week.askedMinutes - week.limitMinutes;
    return [
      spoken
        ? t("hours.spoken", facts)
        : t(week.approvedMinutes > 0 ? "hours.weekMore" : "hours.week", facts),
      ...(over > 0 ? [t("hours.over", { hours: hours(over) })] : []),
    ].join(" · ");
  };
  const timeLeft = (expiresAt: number) => {
    const left = Math.max(0, expiresAt - now);
    return left >= HOUR_MS
      ? t("access.hoursLeft", { hours: Math.floor(left / HOUR_MS) })
      : t("access.minutesLeft", { minutes: Math.ceil(left / 60_000) });
  };

  const requestLine = (item: ItemOf<"REQUEST">): readonly string[] => {
    const { details } = item;
    switch (details.kind) {
      case "OVERTIME":
        return item.overtime === null ? [] : [overtime(item.overtime)];
      case "OFFSITE":
        return [
          ...(details.hours
            ? [between(details.hours.startTime, details.hours.endTime)]
            : []),
          ...(details.location ? [details.location] : []),
        ];
      case "SHIFT_SWAP":
        return item.agrees
          ? [t("swap.yours")]
          : item.colleague?.agreed
            ? [t("swap.agreed")]
            : [];
      case "EXPENSE":
        return [details.title];
      case "ADVANCE":
        return [
          t("money.installments", {
            count: details.installments,
            month: month(details.firstPayMonth),
          }),
        ];
      default:
        return [];
    }
  };
  /** One short line under the picture. */
  const line = (item: InboxItem): string => {
    if (item.source === "ACCESS")
      return [
        ...(item.requestedByName === null
          ? []
          : [t("access.asks", { name: shortName(item.requestedByName) })]),
        timeLeft(item.expiresAt),
      ].join(" · ");
    const facts: string[] = [];
    if (item.source === "CORRECTION") {
      const changed = changedTimes(item);
      facts.push(
        [
          ...(changed.start
            ? [t("time.in", { time: time(item.proposed.startAt) })]
            : []),
          ...(changed.end
            ? [t("time.out", { time: time(item.proposed.endAt) })]
            : []),
          quote(item.reason),
        ].join(" "),
      );
    } else if (item.source === "LEAVE") {
      if (item.partial)
        facts.push(between(item.partial.startTime, item.partial.endTime));
      if (item.left !== null)
        facts.push(t("left", { days: Math.floor(item.left * 10) / 10 }));
      if (item.uncountedBefore)
        facts.push(
          t("notCounted", { date: shortDate(item.uncountedBefore, locale) }),
        );
    } else facts.push(...requestLine(item));
    if (item.standsInFor)
      facts.push(
        t("standsInFor", {
          name: shortName(item.standsInFor.name ?? ""),
          date: shortDate(item.standsInFor.until, locale),
        }),
      );
    else if (item.source !== "CORRECTION" && item.approvedBy)
      facts.push(t("approvedBy", { name: shortName(item.approvedBy) }));
    return facts.join(" · ");
  };

  const correctionTimes = ({
    proposed,
    clocked,
    planned,
  }: ItemOf<"CORRECTION">) => {
    const at = (instant: number | null) =>
      instant === null ? t("time.none") : time(instant);
    return [
      t("time.asked", {
        from: at(proposed.startAt),
        to: at(proposed.endAt),
      }),
      t("time.clocked", { from: at(clocked.startAt), to: at(clocked.endAt) }),
      ...(planned.startAt === null
        ? []
        : [
            t("time.shift", {
              from: at(planned.startAt),
              to: at(planned.endAt),
            }),
          ]),
    ].join(" · ");
  };
  /** What the picture says, for people who listen. */
  const picture = (item: InboxItem): string => {
    if (item.source === "ACCESS") return role(item);
    if (item.source === "CORRECTION") return correctionTimes(item);
    if (item.source === "LEAVE")
      return t("strip", {
        days: Math.round(item.days * 100) / 100,
        dates: leaveDays(item.dates, item.fromDate, item.toDate),
      });
    const { details } = item;
    switch (details.kind) {
      case "OVERTIME":
        return item.overtime === null ? "" : overtime(item.overtime, true);
      case "OFFSITE":
        return t("strip", {
          days: daysBetween(details.from, details.to) + 1,
          dates: days(details.from, details.to),
        });
      case "SHIFT_SWAP":
        return t("swap.with", {
          name: shortName(item.employee.displayName),
          colleague: shortName(item.colleague?.displayName ?? ""),
          date: day(details.date),
        });
      case "HOLIDAY_CHANGE":
        return t("holiday", {
          from: day(details.holidayDate),
          to: day(details.substituteDate),
        });
      default:
        return "";
    }
  };
  /** The exact facts a row leaves out, for one opened row. */
  const exact = (item: InboxItem): readonly string[] => {
    if (item.source === "ACCESS")
      return [
        ...(item.targetName === null
          ? []
          : [t("access.to", { name: item.targetName })]),
        t("asked", { when: when(item.submittedAt) }),
      ];
    return [
      ...(item.source === "CORRECTION" ? [correctionTimes(item)] : []),
      ...(item.source === "LEAVE"
        ? [t("days", { days: Math.round(item.days * 100) / 100 })]
        : []),
      ...(item.source === "REQUEST" && item.details.kind === "OVERTIME"
        ? item.details.intervals.map((interval) =>
            between(interval.startTime, interval.endTime),
          )
        : []),
      ...(item.source === "REQUEST" ? [item.number] : []),
      t("asked", { when: when(item.submittedAt) }),
      ...(item.source !== "CORRECTION" && item.stepCount > 1
        ? [t("step", { step: item.currentStep + 1, total: item.stepCount })]
        : []),
    ];
  };

  return {
    person,
    shortPerson,
    title,
    line,
    picture,
    exact,
    money,
    day,
    when,
    /** The row's own name for a control: `อนุมัติ โอที ส. 26 ธ.ค. ของ…`. */
    names: (item: InboxItem) => ({ title: title(item), name: person(item) }),
  };
}
export type ItemWords = ReturnType<typeof useItemWords>;
