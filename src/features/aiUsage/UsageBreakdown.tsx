"use client";

import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import { PaginationFooter } from "@/components/system/PaginationFooter";
import {
  LOCAL_PAGE_SIZES,
  PageSizeSelect,
} from "@/components/system/PageSizeSelect";

import type { Feature } from "../../../convex/model/aiUsage/usage";
import type { UsageFormat } from "./format";
import { useDimensionLabels } from "./DimensionFilter";
import { costState, type Report } from "./report";
import { CELL, NUMERIC, UsageTable } from "./UsageTable";

/** Contribution of each user, warehouse and model; the feature is row detail. */
export function UsageBreakdown({
  report,
  criteria: filters = "",
  featureLabel,
  format,
}: {
  readonly report: Report;
  /** The selected period and filters; a change starts at page one. */
  readonly criteria?: string;
  readonly featureLabel: (feature: Feature) => string;
  readonly format: UsageFormat;
}) {
  const t = useTranslations("AiUsage");
  const { num, usd, thb } = format;
  // The aggregate is computed once for the whole range; pages only bound how
  // many groups render. A new range or filter starts again at page one.
  const criteria = JSON.stringify([filters, report.range]);
  const [stored, setView] = useState<{
    criteria: string;
    page: number;
    size: (typeof LOCAL_PAGE_SIZES)[number];
  }>({ criteria, page: 1, size: LOCAL_PAGE_SIZES[0] });
  // Changed criteria restart at page one and forget the earlier position,
  // so returning to previous criteria does not resurrect its old page.
  const view =
    stored.criteria === criteria ? stored : { ...stored, criteria, page: 1 };
  if (view !== stored) setView(view);
  const size = view.size;
  const pages = Math.max(1, Math.ceil(report.breakdown.length / size));
  const page = Math.min(view.page, pages);
  const first = (page - 1) * size;
  const rows = report.breakdown.slice(first, first + size);
  // The report labels at most its first 200 actors and 100 warehouses; the
  // displayed page resolves any others by ID.
  const labels = useDimensionLabels(
    rows
      .map((row) => row.actorUserId)
      .filter((id) => !report.users.some((u) => u.id === id)),
    rows.flatMap((row) =>
      row.warehouseId &&
      !report.warehouses.some((w) => w.id === row.warehouseId)
        ? [row.warehouseId]
        : [],
    ),
  );
  const userName = (id: string) =>
    report.users.find((u) => u.id === id)?.name ??
    labels.user(id) ??
    (labels.loading ? "…" : t("unknownUser"));
  const warehouseName = (id: string) =>
    report.warehouses.find((w) => w.id === id)?.name ??
    labels.warehouse(id) ??
    (labels.loading ? "…" : t("unknownWarehouse"));
  const range = {
    from: report.range.from,
    to: report.range.to,
    timezone: report.range.timezone,
  };
  const columns = [
    { key: "user", label: t("colUser") },
    { key: "usd", label: t("colCostUsd"), numeric: true },
    {
      key: "thb",
      label: t("colCostThb"),
      numeric: true,
      className: "hidden sm:table-cell",
    },
    {
      key: "warehouse",
      label: t("warehouse"),
      className: "hidden sm:table-cell",
    },
    { key: "model", label: t("colModel"), className: "hidden sm:table-cell" },
    { key: "calls", label: t("colCalls"), numeric: true },
  ];
  return (
    <section
      aria-labelledby="usage-breakdown"
      className="space-y-2 max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 sm:flex-1">
          <h2 id="usage-breakdown" className="text-lg font-semibold sm:text-xl">
            {t("breakdown")}
          </h2>
          <p className="text-xs text-muted tabular-nums sm:text-sm">
            {t("rangeWithZone", range)}
          </p>
        </div>
      </div>
      <UsageTable
        label={t("breakdown")}
        columns={columns}
        minWidth="min-w-0 sm:min-w-[720px]"
        {...(report.breakdown.length ? {} : { empty: t("breakdownEmpty") })}
      >
        {rows.map((row) => {
          const unconfirmed = costState(row.metrics) === "UNCONFIRMED";
          const m = row.metrics;
          const user = userName(row.actorUserId);
          const warehouse = row.warehouseId
            ? warehouseName(row.warehouseId)
            : t("noWarehouse");
          const estimate = unconfirmed ? "—" : (thb(m.knownCostUsdNano) ?? "—");
          const group = JSON.stringify([
            row.feature,
            row.actorUserId,
            row.warehouseId ?? "",
            row.requestedModel,
            row.environment,
          ]);
          return (
            <Fragment key={group}>
              <tr className="border-border sm:border-b">
                <th scope="row" className={`${CELL} text-left font-medium`}>
                  <span className="block wrap-anywhere">{user}</span>
                  <span className="block text-xs font-normal text-muted">
                    {featureLabel(row.feature)}
                  </span>
                </th>
                <td className={`${CELL} ${NUMERIC} wrap-anywhere`}>
                  {unconfirmed ? (
                    <span className="text-warning">{t("costUnconfirmed")}</span>
                  ) : (
                    <span className="whitespace-nowrap">
                      {usd(m.knownCostUsdNano)}
                    </span>
                  )}
                  {m.unknownAttemptCount ? (
                    <span className="mt-1 block text-xs text-warning">
                      {t("unknown", { count: m.unknownAttemptCount })}
                    </span>
                  ) : null}
                </td>
                <td
                  className={`${CELL} ${NUMERIC} hidden text-muted sm:table-cell`}
                >
                  {estimate}
                </td>
                <td className={`${CELL} hidden break-words sm:table-cell`}>
                  {warehouse}
                </td>
                <td className={`${CELL} hidden max-w-56 sm:table-cell`}>
                  <span className="block break-words">
                    {row.requestedModel}
                  </span>
                  <span className="block text-xs text-muted">
                    {row.environment}
                  </span>
                </td>
                <td className={`${CELL} ${NUMERIC}`}>
                  <span className="block">{num(m.attemptCount)}</span>
                  <span className="block text-xs text-muted sm:hidden">
                    {t("breakdownOperations", { count: m.operationCount })}
                  </span>
                  <span className="hidden text-xs text-muted sm:block">
                    {t("operationsSuccess", {
                      operations: m.operationCount,
                      success: m.successCount,
                    })}
                  </span>
                  <span className="hidden text-xs text-muted sm:block">
                    {m.finishedOperationCount
                      ? t("averageDuration", {
                          seconds: num(
                            m.totalDurationMs / m.finishedOperationCount / 1000,
                            1,
                          ),
                        })
                      : null}
                  </span>
                </td>
              </tr>
              <tr className="border-b border-border last:border-b-0 sm:hidden">
                <td colSpan={3} className="px-1.5 pb-1 text-xs">
                  <details>
                    <summary
                      className="min-h-11 cursor-pointer content-center text-link"
                      aria-label={t("breakdownDetailsFor", {
                        user,
                        feature: featureLabel(row.feature),
                        model: row.requestedModel,
                      })}
                    >
                      {t("breakdownDetails")}
                    </summary>
                    <dl className="grid grid-cols-2 gap-2 pb-2 wrap-anywhere text-muted">
                      <div>
                        <dt>{t("colCostThb")}</dt>
                        <dd className="text-text tabular-nums">{estimate}</dd>
                      </div>
                      <div>
                        <dt>{t("warehouse")}</dt>
                        <dd className="text-text">{warehouse}</dd>
                      </div>
                      <div>
                        <dt>{t("colModel")}</dt>
                        <dd className="text-text">{row.requestedModel}</dd>
                        <dd>{row.environment}</dd>
                      </div>
                      <div>
                        <dt>{t("colCalls")}</dt>
                        <dd className="text-text">
                          {t("operationsSuccess", {
                            operations: m.operationCount,
                            success: m.successCount,
                          })}
                        </dd>
                        {m.finishedOperationCount ? (
                          <dd>
                            {t("averageDuration", {
                              seconds: num(
                                m.totalDurationMs /
                                  m.finishedOperationCount /
                                  1000,
                                1,
                              ),
                            })}
                          </dd>
                        ) : null}
                      </div>
                    </dl>
                  </details>
                </td>
              </tr>
            </Fragment>
          );
        })}
      </UsageTable>
      {report.breakdown.length > LOCAL_PAGE_SIZES[0] && (
        <PaginationFooter
          label={t("breakdownPages")}
          pageSizeControl={
            <PageSizeSelect
              label={t("breakdownPerPage")}
              value={size}
              sizes={LOCAL_PAGE_SIZES}
              onValueChange={(next) =>
                setView({ criteria, page: 1, size: next })
              }
            />
          }
          status={t("breakdownRange", {
            from: first + 1,
            to: first + rows.length,
            total: report.breakdown.length,
          })}
          previousLabel={t("breakdownPrevious")}
          nextLabel={t("breakdownNext")}
          canPrevious={page > 1}
          canNext={page < pages}
          onPrevious={() => setView({ criteria, page: page - 1, size })}
          onNext={() => setView({ criteria, page: page + 1, size })}
        />
      )}
    </section>
  );
}
