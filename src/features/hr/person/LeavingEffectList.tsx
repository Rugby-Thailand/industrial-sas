"use client";

import {
  CalendarX2,
  Inbox,
  KeyRound,
  MailQuestionMark,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { formatBusinessDate } from "../format";
import type { LeavingEffects } from "./leavingData";

export type EffectKey =
  "access" | "stays" | "team" | "answers" | "requests" | "shifts";

/** One line for each thing that happens, or that somebody still has to do. */
export function LeavingEffectList({
  effects,
  only,
  actions = {},
}: {
  readonly effects: LeavingEffects;
  /** Leave out what no longer matters once they are gone. */
  readonly only?: readonly EffectKey[];
  readonly actions?: Partial<Record<EffectKey, ReactNode>>;
}) {
  const lines = useLines(effects).filter(
    ({ key }) => only === undefined || only.includes(key),
  );
  if (lines.length === 0) return null;
  return (
    <ul className="grid gap-1 text-sm leading-6" data-testid="hr-leaving">
      {lines.map(({ key, icon: Icon, text }) => (
        <li key={key} className="flex flex-wrap items-center gap-x-2">
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 text-text">{text}</span>
          {actions[key]}
        </li>
      ))}
    </ul>
  );
}

function useLines({
  access,
  team,
  answers,
  requests,
  shifts,
}: LeavingEffects): readonly {
  readonly key: EffectKey;
  readonly icon: LucideIcon;
  readonly text: string;
}[] {
  const t = useTranslations("Hr.leaving");
  const locale = useLocale();
  const amount = ({ count, more }: { count: number; more: boolean }) => ({
    count,
    more: more ? "+" : "",
  });
  return [
    {
      key: "access" as const,
      icon: KeyRound,
      text:
        access?.ends === true
          ? t("access", { date: formatBusinessDate(access.until, locale) })
          : t("noAccess"),
      shown: access === null || access.ends || access.stays === 0,
    },
    {
      key: "stays" as const,
      icon: KeyRound,
      text: t("stays"),
      shown: (access?.stays ?? 0) > 0,
    },
    {
      key: "team" as const,
      icon: UsersRound,
      text: t("team", amount({ count: team.people.length, more: team.more })),
      shown: team.people.length > 0,
    },
    {
      key: "answers" as const,
      icon: Inbox,
      text: t("answers", amount(answers)),
      shown: answers.count > 0,
    },
    {
      key: "requests" as const,
      icon: MailQuestionMark,
      text: t("requests", amount(requests)),
      shown: requests.count > 0,
    },
    {
      key: "shifts" as const,
      icon: CalendarX2,
      text: t("shifts", amount(shifts)),
      shown: shifts.count > 0,
    },
  ].filter(({ shown }) => shown);
}
