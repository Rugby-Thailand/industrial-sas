"use client";

import { useLocale, useTranslations } from "next-intl";

import { formatBusinessDate } from "../format";
import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import type { MyRequest } from "./look";

/**
 * A request in a few words: what for which days, and who has it now. With
 * `today`, a day of another year says its year.
 */
export function useRequestWords(today?: string) {
  const t = useTranslations("Hr.myRequests");
  const types = useTranslations("Hr.leave.types");
  const locale = useLocale();
  // A day and its month stay on one line.
  const date = (value: string) =>
    (today === undefined || value.slice(0, 4) === today.slice(0, 4)
      ? shortDate(value, locale)
      : formatBusinessDate(value, locale, { short: true })
    ).replaceAll(" ", "\u00a0");
  const days = ({ from, to }: Pick<MyRequest, "from" | "to">) =>
    from === to ? date(from) : `${date(from)} – ${date(to)}`;
  const leave = (type: string, range: Pick<MyRequest, "from" | "to">): string =>
    `${types.has(type) ? types(type) : t("kinds.LEAVE")} ${days(range)}`;
  return {
    days,
    leave,
    title: (item: MyRequest): string =>
      item.source === "LEAVE"
        ? leave(item.leaveType, item)
        : `${t(`kinds.${item.kind}`)} ${days(item)}`,
    status(item: MyRequest): string {
      if (item.source === "REQUEST" && item.paidDate !== undefined)
        return t("paid", { date: date(item.paidDate) });
      if (item.status !== "PENDING" || item.source === "CORRECTION")
        return t(`status.${item.status}`);
      const waiting = item.waitingFor;
      const [first] = waiting?.names ?? [];
      return waiting?.hr
        ? t("withHr")
        : first == null
          ? t("status.PENDING")
          : t("with", { name: shortName(first) });
    },
  };
}
