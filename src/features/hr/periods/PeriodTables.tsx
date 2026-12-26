"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LocalPagination } from "@/components/system/LocalPagination";
import { SectionHeader } from "@/components/ui/SectionHeader";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, hrReviewPath } from "@/lib/navigation";

import { formatBusinessDate } from "../format";
import { HrPagedState, useHrLocalPage, useHrPagedQuery } from "../HrPagedList";
import { Duration, HrInlineError } from "../HrShared";
import type { PeriodRow } from "./preview";

interface EmployeeSummary {
  readonly employeeId: string;
  readonly code: string;
  readonly name: string;
  readonly worked: number;
  readonly outside: number;
  readonly open: number;
  readonly days: number;
}

function summarize(rows: readonly PeriodRow[]): readonly EmployeeSummary[] {
  const map = new Map<string, EmployeeSummary>();
  for (const row of rows) {
    const current = map.get(row.employeeId) ?? {
      employeeId: row.employeeId,
      code: row.employeeCode,
      name: row.employeeName,
      worked: 0,
      outside: 0,
      open: 0,
      days: 0,
    };
    map.set(row.employeeId, {
      ...current,
      worked: current.worked + row.workedMinutes,
      outside: current.outside + row.outsideShiftMinutes,
      open: current.open + (row.status === "READY" ? 0 : 1),
      days: current.days + 1,
    });
  }
  return [...map.values()];
}

/** A large draft's employees, one server page at a time. */
export function DraftEmployees({ periodId }: { readonly periodId: string }) {
  const t = useTranslations("Hr.period");
  const canReview = useHrCan(HR_CODES.review);
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodDraftEmployeesPage,
    { periodId },
    `period-draft-employees:${periodId}`,
  );
  return (
    <section aria-label={t("byEmployee")} className="space-y-2">
      <SectionHeader title={t("byEmployee")} helpText={t("pagedHint")} />
      <HrPagedState<typeof hrRefs.periodDraftEmployeesPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, items) => (
          <TableScroller label={t("byEmployee")}>
            <Table scroll={false} className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("employee")}</TableHead>
                  <TableHead className="text-right">{t("days")}</TableHead>
                  <TableHead className="text-right">{t("worked")}</TableHead>
                  <TableHead className="text-right">{t("open")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const open = item.totals.exceptions + item.totals.unfinished;
                  const first = item.rows.find(
                    (row) => row.status === "EXCEPTION",
                  );
                  return (
                    <TableRow key={item.employeeId}>
                      <TableCell>
                        <span className="block font-semibold text-text">
                          {item.name}
                        </span>
                        <span className="text-xs text-muted">{item.code}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.totals.days}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Duration minutes={item.totals.workedMinutes} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {canReview && first !== undefined ? (
                          <Link
                            href={hrReviewPath({
                              employeeId: first.employeeId,
                              date: first.businessDate,
                            })}
                            className="font-semibold text-warning underline"
                          >
                            {open}
                          </Link>
                        ) : (
                          <span
                            className={
                              open > 0
                                ? "font-semibold text-warning"
                                : undefined
                            }
                          >
                            {open}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </HrPagedState>
      <CursorPagination {...paging} label={t("employeePagination")} />
    </section>
  );
}

/** A large closed version's frozen rows, one server page at a time. */
export function FrozenRows({
  versionId,
  timezone,
}: {
  readonly versionId: string;
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodVersionRowsPage,
    { versionId },
    `period-version-rows:${versionId}`,
  );
  return (
    <section aria-label={t("frozenRows")} className="space-y-2">
      <HrPagedState<typeof hrRefs.periodVersionRowsPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, rows) => (
          <TableScroller label={t("frozenRows")}>
            <Table scroll={false} className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("employee")}</TableHead>
                  <TableHead>{t("date")}</TableHead>
                  <TableHead className="text-right">{t("worked")}</TableHead>
                  <TableHead className="text-right">{t("outside")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.employeeId}:${row.businessDate}`}>
                    <TableCell>
                      <span className="block font-semibold text-text">
                        {row.employeeName}
                      </span>
                      <span className="text-xs text-muted">
                        {row.employeeCode}
                      </span>
                    </TableCell>
                    <TableCell>
                      {formatBusinessDate(row.businessDate, locale, {
                        weekday: true,
                        short: true,
                      })}
                      <span className="sr-only"> {timezone}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Duration minutes={row.workedMinutes} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <Duration minutes={row.outsideShiftMinutes} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </HrPagedState>
      <CursorPagination {...paging} label={t("frozenRowsPagination")} />
    </section>
  );
}

export function EmployeeTable({
  rows,
  scope,
}: {
  readonly rows: readonly PeriodRow[];
  readonly scope: string;
}) {
  const t = useTranslations("Hr.period");
  const summaries = useMemo(() => summarize(rows), [rows]);
  // Totals below always cover every employee; paging only limits rows shown.
  const local = useHrLocalPage(`${scope}:employees`, summaries.length);
  const total = summaries.reduce(
    (sum, item) => ({
      worked: sum.worked + item.worked,
      outside: sum.outside + item.outside,
      open: sum.open + item.open,
    }),
    { worked: 0, outside: 0, open: 0 },
  );
  return (
    <section aria-label={t("byEmployee")}>
      <TableScroller label={t("byEmployee")}>
        <Table scroll={false} className="min-w-[40rem]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("employee")}</TableHead>
              <TableHead className="text-right">{t("days")}</TableHead>
              <TableHead className="text-right">{t("worked")}</TableHead>
              <TableHead className="text-right">{t("outside")}</TableHead>
              <TableHead className="text-right">{t("open")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {summaries.slice(local.start, local.end).map((item) => (
              <TableRow key={item.employeeId}>
                <TableCell>
                  <span className="block font-semibold text-text">
                    {item.name}
                  </span>
                  <span className="text-xs text-muted">{item.code}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.days}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Duration minutes={item.worked} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Duration minutes={item.outside} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <span
                    className={
                      item.open > 0 ? "font-semibold text-warning" : undefined
                    }
                  >
                    {item.open}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>{t("total", { count: summaries.length })}</TableCell>
              <TableCell className="text-right tabular-nums">
                {rows.length}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <Duration minutes={total.worked} />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                <Duration minutes={total.outside} />
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {total.open}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </TableScroller>
      <LocalPagination {...local.controls} label={t("employeePagination")} />
      <p className="mt-2 text-xs text-muted">{t("outsideNote")}</p>
    </section>
  );
}
