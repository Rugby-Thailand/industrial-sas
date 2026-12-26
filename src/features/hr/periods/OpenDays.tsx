"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { LocalPagination } from "@/components/system/LocalPagination";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { HR_CODES, hrReviewPath } from "@/lib/navigation";

import { formatBusinessDate } from "../format";
import { useHrLocalPage } from "../HrPagedList";
import { DayStatusBadge } from "../HrShared";
import type { PeriodRow } from "./preview";

/** Every day of a draft that is not ready, a page at a time. */
export function OpenDays({
  rows,
  scope,
}: {
  readonly rows: readonly PeriodRow[];
  readonly scope: string;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const canReview = useHrCan(HR_CODES.review);
  const open = useMemo(
    () => rows.filter((row) => row.status !== "READY"),
    [rows],
  );
  // Every open day is reachable: the preview holds all of them (bounded by
  // 50 employees × 31 days); paging only limits how many are rendered.
  const local = useHrLocalPage(`${scope}:open`, open.length);
  if (open.length === 0) return null;
  return (
    <section aria-labelledby="hr-period-open" className="space-y-2">
      <SectionHeader id="hr-period-open" title={t("openDays")} />
      <p className="text-sm text-muted" role="status">
        {t("openCount", { count: open.length })}
      </p>
      <RowList flush>
        {open.slice(local.start, local.end).map((row) => (
          <ListRow
            key={`${row.employeeId}:${row.businessDate}`}
            title={row.employeeName}
            facts={
              <>
                {row.employeeCode} ·{" "}
                {formatBusinessDate(row.businessDate, locale, {
                  weekday: true,
                  short: true,
                })}
              </>
            }
            status={
              <DayStatusBadge
                status={row.status}
                issue={row.issue}
                disposition={row.disposition}
              />
            }
            {...(canReview && row.status === "EXCEPTION"
              ? {
                  href: hrReviewPath({
                    employeeId: row.employeeId,
                    date: row.businessDate,
                  }),
                }
              : {})}
          />
        ))}
      </RowList>
      <LocalPagination {...local.controls} label={t("openPagination")} />
    </section>
  );
}
