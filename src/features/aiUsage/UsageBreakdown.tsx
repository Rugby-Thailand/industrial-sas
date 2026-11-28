"use client";

import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import { Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { PaginationFooter } from "@/components/system/PaginationFooter";
import {
  LOCAL_PAGE_SIZES,
  PageSizeSelect,
} from "@/components/system/PageSizeSelect";

import type { Feature } from "../../../convex/model/aiUsage/usage";
import type { UsageFormat } from "./format";
import { useDimensionLabels } from "./DimensionFilter";
import {
  breakdownTotal,
  costState,
  groupBreakdown,
  type BreakdownGroupBy,
  type Metrics,
  type Report,
} from "./report";
import { CELL, NUMERIC, UsageTable } from "./UsageTable";

export type BreakdownSort = "usd" | "calls";
const GROUP_LABEL_KEYS: Readonly<Record<BreakdownGroupBy, string>> = {
  detail: "groupDetail",
  user: "user",
  warehouse: "warehouse",
  feature: "feature",
  model: "model",
};

/**
 * Contribution of each user, warehouse and model (the feature is row
 * detail), or of one chosen dimension. Grouping and sorting apply to the
 * report's whole breakdown before paging, and the footer totals every group.
 */
export function UsageBreakdown({
  report,
  criteria: filters = "",
  featureLabel,
  format,
  group = "detail",
  sort = "usd",
  onViewChange,
}: {
  readonly report: Report;
  /** The selected period and filters; a change starts at page one. */
  readonly criteria?: string;
  readonly featureLabel: (feature: Feature) => string;
  readonly format: UsageFormat;
  readonly group?: BreakdownGroupBy;
  readonly sort?: BreakdownSort;
  /** Shows the Group by and sort controls. */
  readonly onViewChange?: (view: {
    group: BreakdownGroupBy;
    sort: BreakdownSort;
  }) => void;
}) {
  const t = useTranslations("AiUsage");
  const { num, usd, thb } = format;
  const groups = groupBreakdown(report.breakdown, group, sort);
  const all = groups ?? [];
  const detail = group === "detail";
  // The aggregate is computed once for the whole range; pages only bound how
  // many groups render. A new range, filter or grouping starts at page one.
  const criteria = JSON.stringify([filters, report.range, group, sort]);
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
  const pages = Math.max(1, Math.ceil(all.length / size));
  const page = Math.min(view.page, pages);
  const first = (page - 1) * size;
  const shown = all.slice(first, first + size);
  const rows = shown.map((entry) => entry.row);
  // The report labels at most its first 200 actors and 100 warehouses; the
  // displayed page resolves any others by ID.
  const labels = useDimensionLabels(
    group === "detail" || group === "user"
      ? rows
          .map((row) => row.actorUserId)
          .filter((id) => !report.users.some((u) => u.id === id))
      : [],
    rows.flatMap((row) =>
      (group === "detail" || group === "warehouse") &&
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
  const sortColumn = (key: BreakdownSort, label: string) =>
    onViewChange ? (
      <button
        type="button"
        className="inline-flex min-h-touch items-end rounded text-right font-normal whitespace-normal text-link hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => onViewChange({ group, sort: key })}
      >
        <span>
          {label}
          {sort === key ? <span aria-hidden="true"> ↓</span> : null}
        </span>
      </button>
    ) : (
      label
    );
  const columns = [
    {
      key: "user",
      label: detail ? t("colUser") : t(GROUP_LABEL_KEYS[group]),
    },
    {
      key: "usd",
      label: sortColumn("usd", t("colCostUsd")),
      numeric: true,
      ...(onViewChange
        ? { sort: sort === "usd" ? ("descending" as const) : ("none" as const) }
        : {}),
    },
    {
      key: "thb",
      label: t("colCostThb"),
      numeric: true,
      className: "hidden sm:table-cell",
    },
    ...(detail
      ? [
          {
            key: "warehouse",
            label: t("warehouse"),
            className: "hidden sm:table-cell",
          },
          {
            key: "model",
            label: t("colModel"),
            className: "hidden sm:table-cell",
          },
        ]
      : []),
    {
      key: "calls",
      label: sortColumn("calls", t("colCalls")),
      numeric: true,
      ...(onViewChange
        ? {
            sort:
              sort === "calls" ? ("descending" as const) : ("none" as const),
          }
        : {}),
    },
  ];
  const identity = (row: (typeof rows)[number]) => {
    const warehouse = row.warehouseId
      ? warehouseName(row.warehouseId)
      : t("noWarehouse");
    if (group === "user") return { name: userName(row.actorUserId), warehouse };
    if (group === "warehouse") return { name: warehouse, warehouse };
    if (group === "feature")
      return { name: featureLabel(row.feature), warehouse };
    if (group === "model") return { name: row.requestedModel, warehouse };
    return {
      name: userName(row.actorUserId),
      sub: featureLabel(row.feature),
      warehouse,
    };
  };
  const total = breakdownTotal(all);
  const totalState = costState(total);
  const usdCell = (
    m: Pick<
      Metrics,
      "attemptCount" | "unknownAttemptCount" | "knownCostUsdNano"
    >,
  ) => (
    <>
      {costState(m) === "UNCONFIRMED" ? (
        <span className="text-warning">{t("costUnconfirmed")}</span>
      ) : (
        <span className="whitespace-nowrap">{usd(m.knownCostUsdNano)}</span>
      )}
      {m.unknownAttemptCount ? (
        <span className="mt-1 block text-xs text-warning">
          {t("unknown", { count: m.unknownAttemptCount })}
        </span>
      ) : null}
    </>
  );
  const groupOptions = (
    Object.keys(GROUP_LABEL_KEYS) as BreakdownGroupBy[]
  ).map((value) => ({ value, label: t(GROUP_LABEL_KEYS[value]) }));
  return (
    <section
      aria-labelledby="usage-breakdown"
      className="space-y-2 max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 id="usage-breakdown" className="text-lg font-semibold sm:text-xl">
            {t("breakdown")}
          </h2>
          <p className="text-xs text-muted tabular-nums sm:text-sm">
            {t("rangeWithZone", range)}
          </p>
        </div>
        {onViewChange && report.breakdown.length ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden="true">{t("groupBy")}</span>
            <SelectControl
              label={t("groupBy")}
              value={group}
              options={groupOptions}
              onValueChange={(next) => {
                const chosen = groupOptions.find((o) => o.value === next);
                if (chosen) onViewChange({ group: chosen.value, sort });
              }}
              placeholder={t("groupBy")}
              emptyLabel={t("groupBy")}
              size="compact"
              className="w-44"
            />
          </div>
        ) : null}
      </div>
      {onViewChange && report.breakdown.length ? (
        <p className="text-xs text-muted">
          {t(sort === "usd" ? "sortUsdRule" : "sortCallsRule")}
        </p>
      ) : null}
      {!report.complete && report.breakdown.length ? (
        // The server stopped reading at its limit: every group, its order
        // and the footer cover only the rows read, so none is shown as exact.
        <Notice tone="warning" title={t("groupsPartial")} />
      ) : null}
      {groups === null ? (
        <Notice tone="danger" role="alert" title={t("groupsInvalid")} />
      ) : (
        <UsageTable
          label={t("breakdown")}
          columns={columns}
          minWidth={detail ? "min-w-0 sm:min-w-[720px]" : "min-w-0"}
          {...(all.length ? {} : { empty: t("breakdownEmpty") })}
          footer={
            <tr className="font-medium">
              <th scope="row" className={`${CELL} text-left`}>
                {t(
                  report.complete ? "breakdownTotal" : "breakdownTotalPartial",
                )}
                <span className="block text-xs font-normal text-muted">
                  {totalState === "NONE"
                    ? t("noCalls")
                    : t("breakdownCoverage", {
                        known: total.attemptCount - total.unknownAttemptCount,
                        total: total.attemptCount,
                      })}
                </span>
              </th>
              <td className={`${CELL} ${NUMERIC} wrap-anywhere`}>
                {usdCell(total)}
              </td>
              <td
                className={`${CELL} ${NUMERIC} hidden text-muted sm:table-cell`}
              >
                {totalState === "UNCONFIRMED"
                  ? "—"
                  : (thb(total.knownCostUsdNano) ?? "—")}
              </td>
              {detail ? (
                <td colSpan={2} className="hidden sm:table-cell" />
              ) : null}
              <td className={`${CELL} ${NUMERIC}`}>
                {num(total.attemptCount)}
              </td>
            </tr>
          }
        >
          {shown.map(({ key, row, metrics: m }) => {
            const unconfirmed = costState(m) === "UNCONFIRMED";
            const { name, sub, warehouse } = identity(row);
            const estimate = unconfirmed
              ? "—"
              : (thb(m.knownCostUsdNano) ?? "—");
            return (
              <Fragment key={key}>
                <tr className="border-border sm:border-b">
                  <th scope="row" className={`${CELL} text-left font-medium`}>
                    <span className="block wrap-anywhere">{name}</span>
                    {sub ? (
                      <span className="block text-xs font-normal text-muted">
                        {sub}
                      </span>
                    ) : null}
                  </th>
                  <td className={`${CELL} ${NUMERIC} wrap-anywhere`}>
                    {usdCell(m)}
                  </td>
                  <td
                    className={`${CELL} ${NUMERIC} hidden text-muted sm:table-cell`}
                  >
                    {estimate}
                  </td>
                  {detail ? (
                    <>
                      <td
                        className={`${CELL} hidden break-words sm:table-cell`}
                      >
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
                    </>
                  ) : null}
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
                              m.totalDurationMs /
                                m.finishedOperationCount /
                                1000,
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
                        aria-label={
                          detail
                            ? t("breakdownDetailsFor", {
                                user: name,
                                feature: featureLabel(row.feature),
                                model: row.requestedModel,
                              })
                            : t("breakdownGroupDetailsFor", { group: name })
                        }
                      >
                        {t("breakdownDetails")}
                      </summary>
                      <dl className="grid grid-cols-2 gap-2 pb-2 wrap-anywhere text-muted">
                        <div>
                          <dt>{t("colCostThb")}</dt>
                          <dd className="text-text tabular-nums">{estimate}</dd>
                        </div>
                        {detail ? (
                          <>
                            <div>
                              <dt>{t("warehouse")}</dt>
                              <dd className="text-text">{warehouse}</dd>
                            </div>
                            <div>
                              <dt>{t("colModel")}</dt>
                              <dd className="text-text">
                                {row.requestedModel}
                              </dd>
                              <dd>{row.environment}</dd>
                            </div>
                          </>
                        ) : null}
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
      )}
      {all.length > LOCAL_PAGE_SIZES[0] && (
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
            to: first + shown.length,
            total: all.length,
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
