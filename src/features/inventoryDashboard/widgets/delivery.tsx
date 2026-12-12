"use client";

import { useLocale, useTranslations } from "next-intl";
import { CursorPagination } from "@/components/system/CursorPagination";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import { queryFilters } from "../dashboardState";
import { useByCustomer, useLatePage, useSoon } from "../dashboardApi";
import { formatDay } from "../period";
import { BarList, ChartFrame } from "./charts";
import {
  StatusIcon,
  WhenReady,
  WidgetCard,
  useCountText,
  useNumbers,
  type WidgetProps,
} from "./parts";

const listClass =
  "grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 border-t border-border py-2 first:border-t-0";

/** Every late job still here, most days late first, a page at a time. */
export function LateList({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.lateList");
  const locale = useLocale();
  const paging = useCursorPagination({
    scope: `inventory-dashboard-late:${ctx.warehouseId}`,
    criteria: { filters: queryFilters(ctx.filters), today: ctx.today },
  });
  const state = useLatePage(ctx, paging.cursor);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
    >
      <WhenReady state={state}>
        {(page) => (
          <>
            {page.items.length === 0 ? (
              <p className="text-sm text-muted">
                {page.isDone && paging.page === 1
                  ? t("nothingLate")
                  : t("noneOnPage")}
              </p>
            ) : (
              <ul>
                {page.items.map((job) => {
                  const veryLate = job.daysLate > ctx.settings.veryLateDays;
                  return (
                    <li key={job.id} className={listClass}>
                      <span className="min-w-0 text-sm">
                        <b className="font-semibold text-text">
                          {job.factoryOrder}
                        </b>
                        {job.customerName ? (
                          <span className="text-muted">
                            {" "}
                            · {job.customerName}
                          </span>
                        ) : null}
                      </span>
                      <span className="row-span-2 flex items-center gap-1.5 text-xs font-semibold text-text">
                        <StatusIcon
                          tone={veryLate ? "danger" : "warning"}
                          small
                        />
                        {t("daysLate", { days: job.daysLate })}
                      </span>
                      <span className="min-w-0 text-xs text-muted">
                        {[
                          job.partName,
                          job.deliveryOn &&
                            t("due", {
                              date: formatDay(
                                job.deliveryOn,
                                locale,
                                ctx.today,
                              ),
                            }),
                          job.location,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <CursorPagination
              page={paging.page}
              canPrevious={paging.canPrevious}
              canNext={!page.isDone}
              onPrevious={paging.previous}
              onNext={() => paging.next(page.continueCursor)}
              hideOnSinglePage
              label={t("pages")}
            />
          </>
        )}
      </WhenReady>
    </WidgetCard>
  );
}

/** The pick list for the coming days, by due date. */
export function ShipSoon({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.shipSoon");
  const locale = useLocale();
  const count = useCountText();
  const numbers = useNumbers();
  const state = useSoon(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title", { days: ctx.settings.soonDays })}
    >
      <WhenReady state={state}>
        {(soon) =>
          soon.capped ? (
            <p className="text-sm text-muted">
              {t("tooMany", { jobs: count.jobs(soon) })}
            </p>
          ) : soon.days.length === 0 ? (
            <p className="text-sm text-muted">{t("nothingDue")}</p>
          ) : (
            <ul>
              {soon.days.map((day) => {
                const inDays = inclusiveDayCount(ctx.today, day.deliveryOn) - 1;
                const others = day.customerCount - day.customers.length;
                return (
                  <li key={day.deliveryOn} className={listClass}>
                    <span className="min-w-0 text-sm">
                      <b className="font-semibold text-text">
                        {t("when", { days: inDays })}
                      </b>
                      <span className="text-muted">
                        {" "}
                        · {formatDay(day.deliveryOn, locale, ctx.today)}
                      </span>
                    </span>
                    <span className="row-span-2 flex items-center gap-1.5 text-xs font-semibold text-text">
                      {inDays <= 1 ? <StatusIcon tone="warning" small /> : null}
                      {t("jobs", { count: day.jobs })}
                    </span>
                    <span className="min-w-0 text-xs text-muted">
                      {day.customers
                        .map(
                          (customer) =>
                            `${customer.name} (${numbers.number(customer.jobs)})`,
                        )
                        .join(" · ")}
                      {others > 0
                        ? ` ${t("moreCustomers", { count: others })}`
                        : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          )
        }
      </WhenReady>
    </WidgetCard>
  );
}

/** Who leaves goods past the delivery date. */
export function LateByCustomer({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.lateByCustomer");
  const state = useByCustomer(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
    >
      <WhenReady state={state}>
        {(stock) => {
          const rows = stock.customers
            .filter((customer) => customer.late > 0)
            .sort((a, b) => b.late - a.late)
            .slice(0, 8)
            .map((customer) => ({
              id: customer.customerId ?? "none",
              name: customer.name ?? t("noCustomer"),
              late: customer.late,
              jobs: customer.jobs,
            }));
          if (!rows.length)
            return <p className="text-sm text-muted">{t("nothingLate")}</p>;
          return (
            <ChartFrame
              table={{
                caption: t("title"),
                columns: [
                  { label: t("customer") },
                  { label: t("lateJobs"), numeric: true },
                  { label: t("jobsInStock"), numeric: true },
                ],
                rows: rows.map((row) => ({
                  id: row.id,
                  cells: [row.name, row.late, row.jobs],
                })),
              }}
            >
              <BarList
                label={t("title")}
                bars={rows.map((row) => ({
                  id: row.id,
                  label: row.name,
                  value: row.late,
                  valueLabel: String(row.late),
                  detail: t("detail", {
                    name: row.name,
                    late: row.late,
                    jobs: row.jobs,
                  }),
                }))}
              />
              <p className="mt-2 text-xs text-muted">{t("legend")}</p>
            </ChartFrame>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

/** Jobs staying much longer than the customer's other jobs still here. */
export function LongerThanUsual({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.longer");
  const state = useByCustomer(ctx);
  const times = ctx.settings.longerThanUsual;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
      note={t("definition", { times })}
    >
      <WhenReady state={state}>
        {(stock) => {
          const rows = stock.customers
            .filter((customer) => customer.longerThanUsual > 0)
            .sort((a, b) => b.longerThanUsual - a.longerThanUsual)
            .slice(0, 6);
          if (!rows.length)
            return <p className="text-sm text-muted">{t("none")}</p>;
          return (
            <ul>
              {rows.map((customer) => (
                <li key={customer.customerId ?? "none"} className={listClass}>
                  <b className="min-w-0 text-sm font-semibold text-text">
                    {customer.name ?? t("noCustomer")}
                  </b>
                  <span className="row-span-2 text-right text-xs font-semibold text-text">
                    {t("jobs", { count: customer.longerThanUsual })}
                  </span>
                  <span className="min-w-0 text-xs text-muted">
                    {t("usual", {
                      median: Math.round(customer.medianDaysInStock),
                      oldest: customer.oldestDays,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
