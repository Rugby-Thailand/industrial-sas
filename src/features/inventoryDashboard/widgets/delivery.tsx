"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { CursorPagination } from "@/components/system/CursorPagination";
import { useCan } from "@/hooks/useCan";
import { jobScanRecordSearchPath } from "@/lib/navigation";
import { palletJobPath } from "@/lib/storageMapPaths";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import {
  useAlerts,
  useByCustomer,
  useLatePage,
  useSoon,
  type DashboardContext,
  type Ready,
} from "../dashboardApi";
import { queryFilters } from "../dashboardState";
import { formatDay } from "../period";
import { BarList, ChartFrame } from "./charts";
import { CARD_ROWS, RowLink, SeeAll, TopRows } from "./ListSheet";
import {
  Code,
  WhenReady,
  WidgetCard,
  joinDots,
  useCountText,
  useNumbers,
  type WidgetProps,
} from "./parts";
import { OtherCustomersNote } from "./stock";

const rowGrid = "grid grid-cols-[1fr_auto] items-center gap-x-3 py-1.5";
const listClass = `${rowGrid} min-h-10 border-t border-border first:border-t-0`;

type LateJob = Ready<"late">["items"][number];

/**
 * One line per late job. A sheet opens its record, a job on pallets opens on
 * the jobs page, for who may read those.
 */
function LateRows({
  ctx,
  jobs,
}: {
  readonly ctx: DashboardContext;
  readonly jobs: readonly LateJob[];
}) {
  const t = useTranslations("InventoryDashboard.lateList");
  const tp = useTranslations("InventoryDashboard.palletJobs");
  const locale = useLocale();
  const canOpenSheet = useCan("scanRecords", "read");
  const canOpenJob = useCan("buildings", "read");
  const pathOf = (job: LateJob) =>
    job.kind === "PALLETS"
      ? canOpenJob && palletJobPath(job.id, ctx.warehouseId)
      : canOpenSheet &&
        jobScanRecordSearchPath(ctx.warehouseId, job.factoryOrder);
  return (
    <ul>
      {jobs.map((job) => {
        const veryLate = job.daysLate > ctx.settings.veryLateDays;
        const path = pathOf(job);
        // Spaces keep the words apart in a link's accessible name.
        const body = (
          <>
            <span className="min-w-0 text-sm">
              <b className="font-semibold text-text">{job.factoryOrder}</b>
              {job.customerName ? (
                <>
                  {" "}
                  <span className="text-muted">· {job.customerName}</span>
                </>
              ) : null}
            </span>{" "}
            <span className="row-span-2 flex items-center gap-1.5 text-xs font-semibold text-text">
              <StatusIcon tone={veryLate ? "danger" : "warning"} small />
              {t("daysLate", { days: job.daysLate })}
            </span>{" "}
            <span className="min-w-0 text-xs text-muted">
              {joinDots([
                job.partName,
                job.deliveryOn &&
                  t("due", {
                    date: formatDay(job.deliveryOn, locale, ctx.today),
                  }),
                job.kind === "PALLETS"
                  ? tp("left", job.pallets)
                  : job.location && <Code>{job.location}</Code>,
              ])}
            </span>
          </>
        );
        return (
          <li key={job.id} className="border-t border-border first:border-t-0">
            {path ? (
              <RowLink
                href={path}
                // A tap target: at least the touch height.
                className={`${rowGrid} min-h-touch rounded outline-none focus-visible:ring-2 focus-visible:ring-ring`}
              >
                {body}
              </RowLink>
            ) : (
              <div className={`${rowGrid} min-h-10`}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The most late jobs, then "See all": the list is read a page at a time on
 * the server, so the sheet pages it the same way (from page 1 each time it
 * opens, and again when the day or the filters change). Its total is the
 * one the Late cards count. An open sheet stays while the list changes.
 */
export function LateList({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.lateList");
  const count = useCountText();
  const [open, setOpen] = useState(false);
  const state = useLatePage(ctx, null);
  const alerts = useAlerts(ctx);
  const total = alerts.status === "ready" ? alerts.value.late : null;
  const exact =
    total && total.count !== null && !total.capped ? total.count : null;
  const page = state.status === "ready" ? state.value : null;
  const more =
    page !== null &&
    (exact !== null
      ? exact > Math.min(page.items.length, CARD_ROWS)
      : !page.isDone || page.items.length > CARD_ROWS);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      count={total && total.count ? count.jobs(total) : undefined}
    >
      <WhenReady state={state}>
        {(first) => {
          const shown = first.items.slice(0, CARD_ROWS);
          return shown.length ? (
            <LateRows ctx={ctx} jobs={shown} />
          ) : (
            <p className="text-sm text-muted">
              {more ? t("laterPages") : t("nothingLate")}
            </p>
          );
        }}
      </WhenReady>
      {more || open ? (
        <SeeAll
          figure={
            total === null || total.count === null ? null : count.figure(total)
          }
          open={open}
          onOpenChange={setOpen}
        >
          <LatePages
            // A new day or new filters start the list again: an old cursor
            // would read the old list.
            key={`${ctx.today}:${JSON.stringify(queryFilters(ctx.filters))}`}
            ctx={ctx}
          />
        </SeeAll>
      ) : null}
    </WidgetCard>
  );
}

/** Every late job, most days late first, one server page at a time. */
function LatePages({ ctx }: { readonly ctx: DashboardContext }) {
  const t = useTranslations("InventoryDashboard.lateList");
  // The cursors of the pages read so far: local, never in the link.
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null]);
  const state = useLatePage(ctx, cursors.at(-1) ?? null);
  return (
    <WhenReady state={state}>
      {(page) => (
        <>
          {page.items.length === 0 ? (
            <p className="text-sm text-muted">
              {page.isDone && cursors.length === 1
                ? t("nothingLate")
                : t("noneOnPage")}
            </p>
          ) : (
            <LateRows ctx={ctx} jobs={page.items} />
          )}
          <CursorPagination
            page={cursors.length}
            canPrevious={cursors.length > 1}
            canNext={!page.isDone}
            onPrevious={() => setCursors(cursors.slice(0, -1))}
            onNext={() => setCursors([...cursors, page.continueCursor])}
            hideOnSinglePage
            label={t("pages")}
          />
        </>
      )}
    </WhenReady>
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
    <WidgetCard ctx={ctx} definition={definition} size={size}>
      <WhenReady state={state}>
        {(soon) =>
          soon.capped ? (
            <p className="text-sm text-muted">
              {t("tooMany", { jobs: count.jobs(soon) })}
            </p>
          ) : soon.days.length === 0 ? (
            <p className="text-sm text-muted">{t("nothingDue")}</p>
          ) : (
            <TopRows rows={soon.days}>
              {(days) => (
                <ul>
                  {days.map((day) => {
                    const inDays =
                      inclusiveDayCount(ctx.today, day.deliveryOn) - 1;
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
                          {inDays <= 1 ? (
                            <StatusIcon tone="warning" small />
                          ) : null}
                          {t("jobs", { count: day.jobs })}
                        </span>
                        <span className="min-w-0 text-xs text-muted">
                          {day.customers
                            .map(
                              // A no-break space keeps the count with the name.
                              (customer) =>
                                `${customer.name}\u00a0(${numbers.number(customer.jobs)})`,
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
              )}
            </TopRows>
          )
        }
      </WhenReady>
    </WidgetCard>
  );
}

/**
 * Who is late, most late jobs first. A server from before jobs on pallets (a
 * rollback, or between two deploys) leaves `lateBy` out: it has none of those
 * jobs, so the sheets in stock tell it, as they did then.
 */
function lateCustomers(
  stock: Omit<Ready<"byCustomer">, "lateBy"> &
    Partial<Pick<Ready<"byCustomer">, "lateBy">>,
): Ready<"byCustomer">["lateBy"] {
  return (
    stock.lateBy ?? {
      customers: stock.customers
        .filter(({ late }) => late > 0)
        .sort((a, b) => b.late - a.late)
        .map(({ customerId, name, late, jobs }) => ({
          customerId,
          name,
          late,
          open: jobs,
        })),
      others: { customers: 0, late: 0 },
      capped: false,
    }
  );
}

/**
 * Whose jobs are past the delivery date, most late jobs first. Customers past
 * the 50 the read lists are left out, so the count says "50+".
 */
export function LateByCustomer({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.lateByCustomer");
  const state = useByCustomer(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("legend")}
    >
      <WhenReady state={state}>
        {(stock) => {
          const { customers, others, capped } = lateCustomers(stock);
          const rows = customers.map((customer) => ({
            id: customer.customerId ?? "none",
            name: customer.name ?? t("noCustomer"),
            late: customer.late,
            jobs: customer.open,
          }));
          const note =
            others.customers > 0 || capped ? (
              <p className="mt-1 text-xs text-muted">
                {joinDots([
                  others.customers > 0 && t("others", others),
                  capped && t("notAllCounted"),
                ])}
              </p>
            ) : null;
          return (
            <>
              {rows.length ? (
                <TopRows rows={rows} capped={others.customers > 0} note={note}>
                  {(some, all) => (
                    <ChartFrame
                      table={{
                        caption: t("title"),
                        columns: [
                          { label: t("customer") },
                          { label: t("lateJobs"), numeric: true },
                          { label: t("notSent"), numeric: true },
                        ],
                        rows: some.map((row) => ({
                          id: row.id,
                          cells: [row.name, row.late, row.jobs],
                        })),
                      }}
                    >
                      <BarList
                        label={t("title")}
                        max={Math.max(...all.map((row) => row.late))}
                        bars={some.map((row) => ({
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
                    </ChartFrame>
                  )}
                </TopRows>
              ) : (
                <p className="text-sm text-muted">{t("nothingLate")}</p>
              )}
              {note}
            </>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

/**
 * Jobs staying much longer than the customer's other jobs still here, by
 * customer: the top five, then the rest in the sheet.
 */
export function LongerThanUsual({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.longer");
  const state = useByCustomer(ctx);
  const times = ctx.settings.longerThanUsual;
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      info={t("definition", { times })}
    >
      <WhenReady state={state}>
        {(stock) => {
          const rows = stock.customers
            .filter((customer) => customer.longerThanUsual > 0)
            .sort((a, b) => b.longerThanUsual - a.longerThanUsual);
          if (!rows.length)
            return <p className="text-sm text-muted">{t("none")}</p>;
          return (
            <TopRows
              rows={rows}
              capped={stock.others.customers > 0}
              note={<OtherCustomersNote others={stock.others} />}
            >
              {(some) => (
                <ul>
                  {some.map((customer) => (
                    <li
                      key={customer.customerId ?? "none"}
                      className={listClass}
                    >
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
              )}
            </TopRows>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}
