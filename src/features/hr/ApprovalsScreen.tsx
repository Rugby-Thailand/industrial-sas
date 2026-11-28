"use client";

import { CalendarCheck, CalendarX, ClipboardCheck, Clock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FilterRadios } from "@/components/system/FilterRadios";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES, hrReviewPath } from "@/lib/navigation";

import { formatBusinessDate } from "./format";
import { HrActionCard } from "./HrActionCard";
import { filterRangeIssue, HrFilterRange } from "./HrFilterRange";
import { useHrListCriteria } from "./HrListCriteria";
import {
  HrPagedState,
  HrPager,
  HrSearchField,
  useHrPagedQuery,
} from "./HrPagedList";
import { DayStatusBadge, HrGate, useHrBack } from "./HrShared";
import { HrSiteRefusal } from "./HrSiteRecovery";
import { HrSiteSelect } from "./HrSiteSelect";
import { HrStateChip, HrToolbar } from "./HrUi";
import { daysUntil } from "./LeaveReviewScreen";
import { rangeFor } from "./ReviewScreen";

/**
 * Everything waiting for this reviewer's decision in one list (UX-028):
 * leave and cancellation requests, time corrections and other open days.
 * Type, site, employee search and the day range follow the URL, so opening
 * a request (its existing detail route) and coming Back restores the same
 * filtered page; the old Review and Leave review pages keep working.
 */
export function HrApprovalsScreen() {
  const t = useTranslations("Hr.approvals");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      <HrGate code={HR_CODES.review}>
        <ApprovalsContent />
      </HrGate>
    </>
  );
}

const TYPES = ["LEAVE", "CANCELLATION", "CORRECTION", "OPEN_DAY"] as const;
type ApprovalType = (typeof TYPES)[number];
const LIST_DEFAULTS = { type: "", site: "", q: "", from: "", to: "" } as const;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function ApprovalsContent() {
  const t = useTranslations("Hr.approvals");
  const tr = useTranslations("Hr.review");
  const access = useHrAccess();
  const id = useId();
  const today = access.today ?? "";
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "approvals",
  );
  const type = (TYPES as readonly string[]).includes(criteria.type)
    ? (criteria.type as ApprovalType)
    : undefined;
  const range =
    isDate(criteria.from) && isDate(criteria.to)
      ? { from: criteria.from, to: criteria.to }
      : rangeFor(today, undefined);
  const days =
    type === undefined || type === "CORRECTION" || type === "OPEN_DAY";
  // The counts beside each type are the bounded live review counts.
  const summary = useHrQuery(hrRefs.reviewSummary, {});
  const counts =
    summary?.ok && summary.value.ok && "leavePending" in summary.value
      ? summary.value
      : null;
  const countOf = (value: ApprovalType) =>
    counts === null
      ? undefined
      : value === "LEAVE"
        ? counts.leavePending
        : value === "CANCELLATION"
          ? counts.cancellations
          : value === "CORRECTION"
            ? counts.corrections
            : undefined;
  const label = (value: ApprovalType) => {
    const count = countOf(value);
    return count === undefined
      ? t(`type.${value}`)
      : t("typeCount", {
          type: t(`type.${value}`),
          count,
          more: counts?.complete === false ? "+" : "",
        });
  };
  const { view, paging } = useHrPagedQuery(
    hrRefs.approvalsPage,
    {
      ...(type === undefined ? {} : { type }),
      ...(criteria.site === "" ? {} : { warehouseId: criteria.site }),
      ...(criteria.q === "" ? {} : { search: criteria.q }),
      from: range.from,
      to: range.to,
    },
    "approvals",
    entry,
    true,
  );
  return (
    <div className="space-y-4">
      <FilterRadios
        id={`${id}-type`}
        label={t("typeLabel")}
        value={type ?? "ALL"}
        options={[
          { value: "ALL", label: t("type.ALL") },
          ...TYPES.map((value) => ({ value, label: label(value) })),
        ]}
        onChange={(value) =>
          setCriteria({ type: value === "ALL" ? "" : value })
        }
        wrap
      />
      <HrToolbar label={t("filters")}>
        {access.sites.length > 1 ? (
          <div className="grid w-full gap-2 sm:w-56">
            <Label htmlFor={`${id}-site`}>{tr("site")}</Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="approvals-filter"
              filter
              value={criteria.site}
              onChange={(site) => setCriteria({ site })}
              placeholder={tr("allSites")}
              emptyLabel={tr("allSites")}
              allLabel={tr("allSites")}
            />
          </div>
        ) : null}
        <HrSearchField
          id={`${id}-search`}
          label={tr("search")}
          placeholder={tr("searchHint")}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, true)}
          className="grid w-full gap-2 sm:w-56"
        />
        {days ? (
          <HrFilterRange
            id={`${id}-range`}
            {...range}
            max={today}
            onChange={(next) => {
              // Only a complete valid range becomes the URL's criteria.
              if (filterRangeIssue(next, today) === undefined)
                setCriteria({ from: next.from, to: next.to }, true);
            }}
            onPreset={(next) => setCriteria({ from: next.from, to: next.to })}
          />
        ) : null}
      </HrToolbar>
      <HrPagedState
        view={view}
        refused={(code) => (
          <HrSiteRefusal
            code={code}
            site={criteria.site}
            onClearSite={() => setCriteria({ site: "" })}
          />
        )}
      >
        {(_value, rows, { busy }) =>
          rows.length === 0 ? (
            <EmptyState title={t("empty")} body={t("emptyHint")} />
          ) : (
            <ul
              className="space-y-3"
              aria-label={t("listLabel")}
              aria-busy={busy || undefined}
            >
              {(rows as unknown as readonly ApprovalRow[]).flatMap((row) =>
                row.kind === "DAYS" ? (
                  row.items.map((item) => (
                    <li key={`${row.employeeId}:${item.businessDate}`}>
                      <DayRow
                        employeeId={row.employeeId}
                        name={row.employeeName}
                        code={row.employeeCode}
                        item={item}
                      />
                    </li>
                  ))
                ) : (
                  <li key={row._id}>
                    <LeaveRow row={row} />
                  </li>
                ),
              )}
            </ul>
          )
        }
      </HrPagedState>
      <HrPager paging={paging} label={t("pagination")} />
    </div>
  );
}

type DayItem = {
  readonly businessDate: string;
  readonly status: string;
  readonly issue?: string;
  readonly disposition: string | null;
};
type DaysRowValue = {
  readonly kind: "DAYS";
  readonly employeeId: string;
  readonly employeeName: string;
  readonly employeeCode: string;
  readonly items: readonly DayItem[];
};
type ApprovalRow = DaysRowValue | LeaveRowValue;
type LeaveRowValue = {
  readonly _id: string;
  readonly kind: "LEAVE" | "CANCELLATION";
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly employeeName: string;
  readonly employeeCode: string;
};

function LeaveRow({ row }: { readonly row: LeaveRowValue }) {
  const t = useTranslations("Hr.approvals");
  const tl = useTranslations("Hr.leave");
  const locale = useLocale();
  const today = useHrAccess().today;
  const days = today ? daysUntil(today, row.from) : undefined;
  return (
    <HrActionCard
      icon={row.kind === "CANCELLATION" ? CalendarX : CalendarCheck}
      href={`${ROUTES.hrLeaveReview}/${encodeURIComponent(row._id)}`}
      label={`${row.employeeName} · ${row.employeeCode}`}
      description={`${tl(`types.${row.type}`)} · ${formatBusinessDate(row.from, locale, { short: true })} – ${formatBusinessDate(row.to, locale, { short: true })}${
        days === undefined
          ? ""
          : ` · ${
              days === 0
                ? tl("startsToday")
                : days > 0
                  ? tl("startsIn", { days })
                  : tl("startedAgo", { days: -days })
            }`
      }`}
      value={
        <HrStateChip tone={row.kind === "CANCELLATION" ? "warning" : "pending"}>
          {t(`type.${row.kind}`)}
        </HrStateChip>
      }
    />
  );
}

function DayRow({
  employeeId,
  name,
  code,
  item,
}: {
  readonly employeeId: string;
  readonly name: string;
  readonly code: string;
  readonly item: DayItem;
}) {
  const locale = useLocale();
  return (
    <HrActionCard
      icon={item.issue === "PENDING_CORRECTION" ? ClipboardCheck : Clock}
      href={hrReviewPath({
        employeeId,
        date: item.businessDate,
        focus: "decision",
      })}
      label={`${name} · ${code}`}
      description={formatBusinessDate(item.businessDate, locale, {
        weekday: true,
        short: true,
      })}
      value={
        <DayStatusBadge
          status={item.status}
          issue={item.issue}
          disposition={item.disposition}
        />
      }
    />
  );
}
