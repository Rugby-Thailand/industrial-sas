"use client";

import {
  CalendarCheck,
  CalendarX,
  ChevronDown,
  ClipboardCheck,
  Clock,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FilterRadios } from "@/components/system/FilterRadios";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/PageHeader";
import { panelClassName } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { useUrlBackedState } from "@/lib/deepLink";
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
  const [dateDraft, setDateDraft] = useUrlBackedState(
    JSON.stringify([entry, range.from, range.to]),
    range,
  );
  const days =
    type === undefined || type === "CORRECTION" || type === "OPEN_DAY";
  // Type chips carry no counts: the bounded live totals are not scoped to
  // this list's site, search or days, so beside a filter they would claim
  // more than the list shows. Today's strip links each exact count here.
  const label = (value: ApprovalType) => t(`type.${value}`);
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
            {...dateDraft}
            max={today}
            onChange={(next) => {
              setDateDraft(next);
              if (filterRangeIssue(next, today) === undefined)
                setCriteria({ from: next.from, to: next.to }, true);
            }}
            onPreset={(next) => {
              setDateDraft(next);
              setCriteria({ from: next.from, to: next.to });
            }}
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
              {/* One row per paged record: an employee's open days stay
                  inside their row, so the page size bounds the list. */}
              {(rows as unknown as readonly ApprovalRow[]).map((row) =>
                row.kind === "DAYS" ? (
                  <li key={row.employeeId}>
                    {row.items.length === 1 ? (
                      <DayRow
                        employeeId={row.employeeId}
                        name={row.employeeName}
                        code={row.employeeCode}
                        item={row.items[0]!}
                      />
                    ) : (
                      <EmployeeDays row={row} />
                    )}
                  </li>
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

/** An employee's several open days: one row that expands to each day. */
function EmployeeDays({ row }: { readonly row: DaysRowValue }) {
  const t = useTranslations("Hr.approvals");
  const locale = useLocale();
  const dates = row.items.map((item) => item.businessDate).sort();
  const short = (date: string) =>
    formatBusinessDate(date, locale, { short: true });
  return (
    <details className={`group ${panelClassName({ padding: "compact" })}`}>
      <summary className="flex min-h-touch cursor-pointer list-none items-center gap-3 rounded-lg focus-ring [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-raised text-link"
        >
          <Clock className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          {/* An unbroken long name wraps; it never hides the code. */}
          <span className="block text-sm font-semibold wrap-anywhere text-text">
            {`${row.employeeName} · ${row.employeeCode}`}
          </span>
          <span className="block text-xs leading-relaxed wrap-anywhere text-muted">
            {`${t("openDays", { count: row.items.length })} · ${short(dates[0]!)} – ${short(dates.at(-1)!)}`}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180"
        />
      </summary>
      <ul
        aria-label={t("employeeDays", { name: row.employeeName })}
        className="mt-2 divide-y divide-border border-t border-border"
      >
        {row.items.map((item) => (
          <li key={item.businessDate}>
            <Link
              href={hrReviewPath({
                employeeId: row.employeeId,
                date: item.businessDate,
                focus: "decision",
              })}
              className="flex min-h-touch items-center justify-between gap-3 rounded-sm px-1 text-sm text-text focus-ring hover:bg-raised"
            >
              <span>
                <span className="sr-only">{`${row.employeeName} · `}</span>
                {formatBusinessDate(item.businessDate, locale, {
                  weekday: true,
                  short: true,
                })}
              </span>
              <DayStatusBadge
                status={item.status}
                issue={item.issue}
                disposition={item.disposition}
              />
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
