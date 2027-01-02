"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { subscribeMinute, useBusinessDate } from "@/hooks/useBusinessClock";
import {
  businessDateIn,
  dateFormat,
  formatTime,
  intlLocale,
} from "@/lib/dateFormat";
import { addDays } from "../../../convex/model/hr/calendar";
import type { Chat, ChatMessage, Refusal } from "./lineApi";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const useTimezone = () =>
  useWorkspace().organization?.timezone ?? "Asia/Bangkok";

/** What a chat is called: our own name for it, whose it is, or LINE's name. */
export function useChatName() {
  const t = useTranslations("CustomerLine");
  return useCallback(
    ({ name, customer, lineName, kind }: Chat) => {
      const main = name ?? customer?.name ?? lineName ?? t(`unnamed.${kind}`);
      const rest = [
        name === undefined ? undefined : customer?.name,
        // Whom one talks to, where the chat is called after the customer.
        kind === "PERSON" ? lineName : undefined,
      ].filter((one) => one !== undefined && one !== main);
      return { main, rest: [...new Set(rest)] as readonly string[] };
    },
    [t],
  );
}

/** A day within this many days needs no year to be clear. */
const NEAR = 300;

/** Times as people say them: “14:02”, “Yesterday 14:02”, “Mon 4 Jan 14:02”. */
export function useTimes() {
  const t = useTranslations("CustomerLine.when");
  const locale = useLocale();
  const timezone = useTimezone();
  const today = useBusinessDate(timezone);
  return useMemo(() => {
    const dayOf = (at: number) => businessDateIn(at, timezone);
    const nameOf = (date: string, weekday: boolean) =>
      date === today
        ? t("today")
        : date === addDays(today, 1)
          ? t("tomorrow")
          : date === addDays(today, -1)
            ? t("yesterday")
            : dateFormat(intlLocale(locale), {
                ...(weekday ? { weekday: "short" } : {}),
                day: "numeric",
                month: "short",
                ...(date > addDays(today, -NEAR) && date < addDays(today, NEAR)
                  ? {}
                  : { year: "numeric" }),
                timeZone: "UTC",
              }).format(new Date(`${date}T00:00:00Z`));
    const day = (date: string) => nameOf(date, true);
    const time = (at: number) => formatTime(at, locale, timezone);
    return {
      today,
      dayOf,
      day,
      time,
      /** The time of today, else the day in few letters. */
      short: (at: number) =>
        dayOf(at) === today ? time(at) : nameOf(dayOf(at), false),
      full: (at: number) => t("at", { day: day(dayOf(at)), time: time(at) }),
    };
  }, [t, locale, timezone, today]);
}

/** The time in steps of a minute; what uses it is drawn again with each. */
export const useMinute = () =>
  useSyncExternalStore(
    subscribeMinute,
    () => Math.floor(Date.now() / MINUTE) * MINUTE,
    () => 0,
  );

/** How long it is since then. Only the label that says it ticks. */
export function useWaited(since: number): string {
  const t = useTranslations("CustomerLine.waits");
  const minutes = useSyncExternalStore(
    subscribeMinute,
    () => Math.max(0, Math.floor((Date.now() - since) / MINUTE)),
    () => 0,
  );
  const ms = minutes * MINUTE;
  return ms < MINUTE
    ? t("now")
    : ms < HOUR
      ? t("minutes", { number: minutes })
      : ms < DAY
        ? t("hours", { number: Math.floor(ms / HOUR) })
        : t("days", { count: Math.floor(ms / DAY) });
}

/** One line of what was said last, and who said it. */
export function usePreview() {
  const t = useTranslations("CustomerLine");
  return useCallback(
    ({ last, kind }: Chat) => {
      if (last === undefined) return "";
      const text = last.deleted
        ? t("preview.deleted")
        : (last.text ?? t(`preview.${last.kind}`));
      const name =
        last.from === "CUSTOMER"
          ? kind === "PERSON"
            ? null
            : (last.by ?? t("someone.GROUP"))
          : last.from === "STAFF"
            ? last.mine
              ? t("you")
              : (last.by ?? t("colleague"))
            : t("app");
      return name === null ? text : t("preview.from", { name, text });
    },
    [t],
  );
}

/** Who wrote a message, with a number where two people have one name. */
export function useSender(chat: Pick<Chat, "kind" | "lineName">) {
  const t = useTranslations("CustomerLine");
  const { kind, lineName } = chat;
  return useCallback(
    (message: ChatMessage, numbers: ReadonlyMap<string, number>) => {
      const { from, by, mine, personId } = message;
      if (from === "APP") return t("app");
      if (from === "STAFF") return mine ? t("you") : (by ?? t("colleague"));
      const name =
        by ??
        (kind === "PERSON" ? lineName : undefined) ??
        t(`someone.${kind}`);
      const number = personId === undefined ? undefined : numbers.get(personId);
      return number === undefined ? name : t("numbered", { name, number });
    },
    [t, kind, lineName],
  );
}

type Words = ReturnType<typeof useTranslations<"CustomerLine">>;
/** A chat with one person is closed by that person, and a group is left. */
export const reasonIn = <Code extends string>(
  kind: Chat["kind"],
  code: Code,
): Code | "LINE_PERSON_CLOSED" =>
  kind === "PERSON" && code === "LINE_CHAT_CLOSED"
    ? "LINE_PERSON_CLOSED"
    : code;

/** When somebody answered a message: only the time on the same day. */
export function useAnsweredAt() {
  const { dayOf, time, full } = useTimes();
  return (at: number, messageAt: number) =>
    dayOf(at) === dayOf(messageAt) ? time(at) : full(at);
}

/** Why something did not work, in words that say what to do about it. */
export function refusalWords(
  t: Words,
  kind: Chat["kind"],
  { code, by }: Refusal,
): string {
  if (code === "ANSWERED_ALREADY")
    return by === undefined
      ? t("errors.ANSWERED_ALREADY_NOBODY")
      : t("errors.ANSWERED_ALREADY", { name: by });
  const key = [`errors.${code}`, `why.${reasonIn(kind, code)}`].find((one) =>
    t.has(one as never),
  );
  return t((key ?? "errors.UNKNOWN") as never);
}
