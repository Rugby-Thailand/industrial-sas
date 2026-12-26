"use client";

import { useLocale, useTranslations } from "next-intl";

import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import type { MyRequest } from "./look";

/** A request in a few words: what for which days, and who has it now. */
export function useRequestWords() {
  const t = useTranslations("Hr.myRequests");
  const types = useTranslations("Hr.leave.types");
  const locale = useLocale();
  const days = ({ from, to }: Pick<MyRequest, "from" | "to">) =>
    from === to
      ? shortDate(from, locale)
      : `${shortDate(from, locale)} – ${shortDate(to, locale)}`;
  return {
    days,
    title(item: MyRequest): string {
      const name =
        item.source === "LEAVE" && types.has(item.leaveType)
          ? types(item.leaveType)
          : t(`kinds.${item.kind}`);
      return `${name} ${days(item)}`;
    },
    status(item: MyRequest): string {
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
