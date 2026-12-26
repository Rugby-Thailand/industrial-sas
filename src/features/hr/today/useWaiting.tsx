"use client";

import {
  Banknote,
  CalendarCheck,
  CircleAlert,
  ClockAlert,
  FileWarning,
  ListChecks,
  Megaphone,
  UserCheck,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { useHrQuery } from "@/hooks/useHrQuery";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  HR_CODES,
  ROUTES,
  canOpenTarget,
  destinationHref,
  mePath,
  myLetterPath,
} from "@/lib/navigation";

import { addDays, formatBusinessDate } from "../format";
import { useOwnLetters } from "../me/useOwnLetters";
import { daysBetween } from "../parts/dayLine";
import { Ring } from "../parts/Ring";
import { RowIcon } from "../parts/RowIcon";
import { shortDate } from "../parts/shortDate";
import { shortName } from "../parts/shortName";
import { usePayRunNews } from "../payroll/usePayRunNews";
import { dayInPeriod, periodName } from "../periods/month";
import { useReadThrough } from "./useReadThrough";

/** One thing that waits, and where it is done. */
export interface WaitingItem {
  readonly key: string;
  readonly leading: ReactNode;
  readonly title: string;
  readonly facts?: string;
  readonly end?: ReactNode;
  readonly href: string | undefined;
}
/**
 * One kind of work with its own query, so a refusal or a slow answer leaves
 * the others alone.
 */
export interface WaitingSource {
  readonly items: readonly WaitingItem[];
  readonly loading: boolean;
  readonly failed: boolean;
  readonly refresh?: () => void;
  /** There may be something, so nobody is told that nothing waits. */
  readonly unsure?: boolean;
}

/** Documents are renewed a month ahead, as long as probation is announced. */
const NOTICE_DAYS = 30;
const SHARED = { shareResultMs: 60_000 } as const;
/** With more workplaces than this one row counts them. */
const MAX_PLACES = 3;

const useOpens = () => {
  const { permissions } = useHrAccess();
  return (target: Parameters<typeof canOpenTarget>[0]) =>
    canOpenTarget(target, permissions)
      ? (destinationHref(target) ?? undefined)
      : undefined;
};

/**
 * How many decisions wait for this person. A number that is not known is not
 * shown; the page itself says what is there.
 */
export function useApprovals(): WaitingSource {
  const t = useTranslations("Hr.waiting");
  const { today } = useHrAccess();
  const href = useOpens()({ key: "hr.approvals" });
  const asks = href !== undefined && today !== undefined;
  const answer = useHrQuery(
    hrRefs.inboxCount,
    asks ? { today } : "skip",
    false,
  );
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  const count = value?.waiting;
  return {
    loading: asks && answer === undefined,
    failed: answer !== undefined && value === undefined,
    unsure: count === "UNKNOWN",
    items:
      count === undefined || count === 0 || count === "UNKNOWN"
        ? []
        : [
            {
              key: "approvals",
              leading: <RowIcon icon={ListChecks} />,
              title: t("approvals"),
              end: (
                <span className="text-lg leading-7 font-semibold text-pending tabular-nums">
                  {count === "MANY" ? "99+" : count}
                </span>
              ),
              href,
            },
          ],
  };
}

/** Whose approvals this person looks after today, and until when. */
export function useStandIns(): WaitingSource {
  const t = useTranslations("Hr.waiting");
  const locale = useLocale();
  const opens = useOpens();
  const answer = useHrQuery(hrRefs.standIns, {}, false);
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  return {
    loading: answer === undefined,
    failed: answer !== undefined && value === undefined,
    items: (value?.items ?? []).map((item) => ({
      key: item.id,
      leading: <RowIcon icon={UserCheck} />,
      title: t("standIn", { name: shortName(item.name ?? "") }),
      facts: t("until", { date: shortDate(item.toDate, locale) }),
      end: <EntityAvatar name={item.name ?? ""} size="sm" />,
      href: opens({ key: "hr.approvals" }),
    })),
  };
}

/** How far each workplace is from closing its month. */
export function useOpenPeriods(): WaitingSource {
  const t = useTranslations("Hr.waiting");
  const locale = useLocale();
  const { data, loading, error, refresh } = usePointInTimeQuery(
    hrRefs.openPeriods,
    useHrCan(HR_CODES.close) ? {} : "skip",
    SHARED,
  );
  const value = data?.ok && data.value.ok ? data.value : undefined;
  const items = (value?.items ?? []).filter(
    (item) =>
      // A month in progress waits for nobody until a day needs a decision.
      item.ended || item.done !== item.total || item.status === "CLOSING",
  );
  const row = (item: (typeof items)[number]): WaitingItem => {
    const { done, total } = item;
    const words =
      item.status === "CLOSING"
        ? t("closing")
        : done === null || total === null
          ? item.ended
            ? t("notClosed")
            : t("ends", { date: dayInPeriod(item.endDate, locale) })
          : done === total
            ? t("ready")
            : t("left", { left: total - done, total });
    return {
      key: item.periodId,
      leading: <RowIcon icon={CalendarCheck} />,
      title: t("monthEnd", { month: periodName(item, locale, value?.today) }),
      facts: items.length > 1 ? `${item.siteName} · ${words}` : words,
      end:
        done === null || total === null ? undefined : (
          <Ring done={done} total={total} label={null} className="size-10">
            <span className="text-xs">{done}</span>
          </Ring>
        ),
      href: ROUTES.hrPeriods,
    };
  };
  return {
    loading,
    failed: error !== undefined || (data !== undefined && value === undefined),
    refresh,
    items:
      items.length <= MAX_PLACES
        ? items.map(row)
        : [
            {
              key: "periods",
              leading: <RowIcon icon={CalendarCheck} />,
              title: t("monthEnds"),
              facts: t("places", { count: items.length }),
              href: ROUTES.hrPeriods,
            },
          ],
  };
}

/** What the pay run waits for, for whoever may read pay. */
export function usePayRun(): WaitingSource {
  const { news, ...state } = usePayRunNews();
  return {
    ...state,
    items:
      news === null
        ? []
        : [{ key: "payRun", leading: <RowIcon icon={Banknote} />, ...news }],
  };
}

/** Warning letters the reader has not acknowledged yet, one row for all. */
export function useLetters(): WaitingSource {
  const t = useTranslations("Hr.waiting");
  const own = useHrCan(HR_CODES.self);
  const { outcome, waiting } = useOwnLetters(own);
  const [first] = waiting;
  return {
    loading: own && outcome === undefined,
    failed: outcome?.ok === false,
    items:
      first === undefined
        ? []
        : [
            {
              key: "letters",
              leading: <RowIcon icon={FileWarning} />,
              title: t("letter"),
              facts:
                waiting.length === 1
                  ? t("letterFacts")
                  : t("letters", { count: waiting.length }),
              href:
                waiting.length === 1
                  ? myLetterPath(first.id)
                  : mePath("letters"),
            },
          ],
  };
}

/** The newest pinned notice that somebody has not confirmed. */
export function useUnconfirmedNotice(): WaitingSource {
  const t = useTranslations("Hr.news");
  const { data, loading, error, refresh } = usePointInTimeQuery(
    hrRefs.announcementProgress,
    useHrCan(HR_CODES.announcements) ? {} : "skip",
    SHARED,
  );
  const value = data?.ok && data.value.ok ? data.value : undefined;
  const notice = value?.notice;
  const waiting = value?.notice ? value.total - value.confirmed : 0;
  return {
    loading,
    failed: error !== undefined || (data !== undefined && value === undefined),
    refresh,
    items:
      notice && waiting > 0
        ? [
            {
              key: notice.id,
              leading: <RowIcon icon={Megaphone} />,
              title: notice.title,
              facts: t("today", { count: waiting }),
              href: `${ROUTES.hrAnnouncements}?notice=${encodeURIComponent(notice.id)}&waiting=1`,
            },
          ]
        : [],
  };
}

interface PersonDue {
  readonly key: string;
  readonly employeeId: string;
  readonly name: string;
  readonly date: string;
  readonly words: (date: string) => string;
}

/** A refusal is no answer: the row says so instead of being left out. */
class Refused extends Error {}
function answered<Value>(
  outcome:
    { readonly ok: true; readonly value: Value } | { readonly ok: false },
): Value {
  if (!outcome.ok) throw new Refused();
  return outcome.value;
}

function useDue(
  kind: "PROBATION" | "RETIREMENT" | "SOCIAL_SECURITY",
  today: string | undefined,
  allowed: boolean,
) {
  const { identityKey } = useHrAccess();
  const t = useTranslations("Hr.waiting");
  const { found, ...state } = useReadThrough(
    allowed && today !== undefined
      ? `${identityKey}:due:${kind}:${today}`
      : null,
    async (client, cursor) => {
      const value = answered(
        await client.query(hrRefs.peopleDue, {
          kind,
          today: today ?? "",
          ...(cursor === undefined ? {} : { cursor }),
        }),
      );
      if (!value.ok) throw new Refused();
      return value;
    },
  );
  return {
    ...state,
    more: found?.more ?? false,
    people: (found?.items ?? []).map((item): PersonDue => ({
      key: `${kind}:${item.employeeId}`,
      employeeId: item.employeeId,
      name: item.displayName,
      date: item.dueDate,
      words: (date) => t(`due.${kind}`, { date }),
    })),
  };
}

function useExpiring(today: string | undefined, allowed: boolean) {
  const { identityKey } = useHrAccess();
  const t = useTranslations("Hr.waiting");
  const { found, ...state } = useReadThrough(
    allowed && today !== undefined ? `${identityKey}:expiring:${today}` : null,
    async (client, cursor) =>
      answered(
        await client.query(hrRefs.expiringDocuments, {
          until: addDays(today ?? "", NOTICE_DAYS),
          ...(cursor === undefined ? {} : { cursor }),
        }),
      ),
  );
  return {
    ...state,
    more: found?.more ?? false,
    people: (found?.items ?? []).map((item): PersonDue => {
      const date = item.expiresDate ?? "";
      return {
        key: `document:${item.id}`,
        employeeId: item.employeeId,
        name: item.employeeName,
        date,
        words: (day) =>
          t(today !== undefined && date < today ? "expired" : "expires", {
            title: item.title,
            date: day,
          }),
      };
    }),
  };
}

/**
 * People with a date to act on, the earliest first: a document that ends,
 * probation, retirement or the social security age.
 */
export function usePeopleDue(): WaitingSource & { readonly more: boolean } {
  const locale = useLocale();
  const opens = useOpens();
  const { today } = useHrAccess();
  const read = useHrCan(HR_CODES.peopleRead);
  const privately = useHrCan(HR_CODES.privateRead);
  const sources = [
    useExpiring(today, privately),
    useDue("PROBATION", today, read),
    useDue("RETIREMENT", today, read && privately),
    useDue("SOCIAL_SECURITY", today, read && privately),
  ];
  const day = (date: string) =>
    today !== undefined && Math.abs(daysBetween(today, date)) > 300
      ? formatBusinessDate(date, locale)
      : shortDate(date, locale);
  return {
    loading: sources.some((source) => source.loading),
    failed: sources.some((source) => source.failed),
    refresh: () => {
      for (const source of sources) if (source.failed) source.refresh();
    },
    more: sources.some((source) => source.more),
    items: sources
      .flatMap((source) => source.people)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((person) => ({
        key: person.key,
        leading: <EntityAvatar name={person.name} size="sm" />,
        title: shortName(person.name),
        facts: person.words(day(person.date)),
        end:
          today !== undefined && person.date < today ? (
            <CircleAlert
              aria-hidden="true"
              className="size-[18px] text-danger"
            />
          ) : (
            <ClockAlert
              aria-hidden="true"
              className="size-[18px] text-warning"
            />
          ),
        href: opens({
          key: "hr.employeeEdit",
          employeeId: person.employeeId,
          focus: "details",
        }),
      })),
  };
}
