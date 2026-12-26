"use client";

import {
  ArrowRight,
  CalendarX,
  ClockAlert,
  Hourglass,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { LocalPagination } from "@/components/system/LocalPagination";
import { RowList } from "@/components/ui/ListRow";
import { Link } from "@/i18n/navigation";
import { updateHistoryMetadata } from "@/lib/browser/history";
import { HR_CODES } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { useHrLocalPage } from "../HrPagedList";
import { shortName } from "../parts/shortName";
import { dayInPeriod } from "./month";
import { fixHref, type PersonLeft } from "./readiness";

const ICONS: Readonly<Record<string, LucideIcon>> = {
  MISSING_RECORD: CalendarX,
  OUTSIDE_EMPLOYMENT: UserX,
  PENDING_CORRECTION: Hourglass,
};
const RETURN_KEY = "hrPeopleLeft";

/**
 * Who holds the month open, one line each with the first day to look at. The
 * line opens where it is put right, and Back returns to that line, or to the
 * next person when it is done.
 */
export function PeopleLeft({
  scope,
  label,
  people,
}: {
  readonly scope: string;
  readonly label: string;
  readonly people: readonly PersonLeft[];
}) {
  const t = useTranslations("Hr.monthEnd");
  const why = useTranslations("Hr.monthEnd.why");
  const locale = useLocale();
  const can = {
    review: useHrCan(HR_CODES.review),
    people: useHrCan(HR_CODES.peopleManage),
  };
  const local = useHrLocalPage(`${scope}:left`, people.length);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const saved: unknown = window.history.state?.[RETURN_KEY];
    if (typeof saved !== "object" || saved === null) return;
    const { scope: from, row } = saved as { scope?: string; row?: number };
    if (from !== scope || typeof row !== "number") return;
    updateHistoryMetadata((state) => {
      delete state[RETURN_KEY];
    });
    const links = list.current?.querySelectorAll("a");
    links?.[Math.min(row, links.length - 1)]?.focus();
  }, [scope]);
  const leave = (row: number) =>
    updateHistoryMetadata((state) => {
      state[RETURN_KEY] = { scope, row };
    });
  return (
    <div ref={list} className="space-y-2">
      <RowList flush aria-label={label}>
        {people.slice(local.start, local.end).map((person, row) => {
          const waits = person.status !== "EXCEPTION";
          const Icon = waits
            ? Hourglass
            : (ICONS[person.issue ?? ""] ?? ClockAlert);
          const href = fixHref(person, can);
          const body = (
            <>
              <Icon
                aria-hidden="true"
                className={cn(
                  "size-5 shrink-0",
                  waits ? "text-muted" : "text-warning",
                )}
              />
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
                <span className="text-sm leading-6 text-text">
                  <span aria-hidden="true">{shortName(person.name)}</span>
                  <span className="sr-only">{person.name}</span>
                </span>{" "}
                <span className="text-[0.8125rem] leading-6 text-muted">
                  {dayInPeriod(person.date, locale)}{" "}
                  {waits
                    ? why("IN_PROGRESS")
                    : why(
                        person.issue !== undefined && why.has(person.issue)
                          ? person.issue
                          : "OTHER",
                      )}
                  {person.more > 0
                    ? ` · ${t("moreDays", { days: person.more })}`
                    : null}
                </span>
              </span>
              {href === null ? null : (
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-link"
                />
              )}
            </>
          );
          const shape =
            "flex min-h-12 min-w-0 items-center gap-3 px-1 py-1.5 dense:min-h-11";
          return (
            <li key={person.employeeId} className="min-w-0">
              {href === null ? (
                <div className={shape}>{body}</div>
              ) : (
                <Link
                  href={href}
                  prefetch={false}
                  onClick={() => leave(row)}
                  className={cn(
                    shape,
                    "rounded-md transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  )}
                >
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </RowList>
      <LocalPagination {...local.controls} label={t("leftPages")} />
    </div>
  );
}
