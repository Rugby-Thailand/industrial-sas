"use client";

import { useMutation, useQuery } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/Panel";
import { SelectControl } from "@/components/ui/SelectControl";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { formatBusinessDate } from "./format";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import { hrRefs } from "@/lib/convex/hrApi";
import type { RefValue } from "@/lib/convex/clientRef";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import {
  compareDates,
  inclusiveDayCount,
} from "../../../convex/model/hr/calendar";
import { LEAVE_TYPES } from "../../../convex/model/hr/policy";
import {
  HrGate,
  HrInlineError,
  HrQueryState,
  SectionTitle,
  useHrBack,
  WriteFeedback,
} from "./HrShared";
import { useHrListCriteria } from "./HrListCriteria";
import {
  HrPagedState,
  HrPager,
  HrSearchField,
  useHrPagedQuery,
  type HrPageRow,
} from "./HrPagedList";
import { HrSiteRefusal } from "./HrSiteRecovery";
import { HrSiteSelect } from "./HrSiteSelect";
import { HrToolbar } from "./HrUi";
import { LeaveRequestCard, type LeaveRequest } from "./LeaveScreen";
import { useHrWrite } from "./useHrWrite";

type QueueItem = HrPageRow<typeof hrRefs.leaveQueuePage>;
export function HrLeaveReviewScreen() {
  const t = useTranslations("Hr.leave");
  const back = useHrBack();
  return (
    <>
      <PageHeader
        title={t("reviewTitle")}
        summary={t("reviewSummary")}
        {...back}
      />
      <HrGate code={HR_CODES.review}>
        <ReviewContent />
      </HrGate>
    </>
  );
}
const LIST_DEFAULTS = { site: "", type: "", q: "" } as const;

function ReviewContent() {
  const t = useTranslations("Hr.leave");
  const tr = useTranslations("Hr.review");
  const access = useHrAccess();
  const id = useId();
  // Site, type and search follow the URL, so Back from a record, a reload
  // or Back/Forward return to the same filtered page.
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "leave-review",
  );
  // Every reviewable request is reachable a page at a time, soonest leave
  // first; the position survives opening a request and coming Back.
  const { view, paging } = useHrPagedQuery(
    hrRefs.leaveQueuePage,
    {
      ...(criteria.site === "" ? {} : { warehouseId: criteria.site }),
      ...(criteria.type === "" ? {} : { type: criteria.type }),
      ...(criteria.q === "" ? {} : { search: criteria.q }),
    },
    "leave-review",
    entry,
  );
  return (
    <section aria-label={t("reviewTitle")} className="space-y-4">
      <HrToolbar label={t("reviewFilters")}>
        {access.sites.length > 1 ? (
          <div className="grid w-full gap-2 sm:w-56">
            <Label htmlFor={`${id}-site`}>{tr("site")}</Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="leave-review-filter"
              filter
              value={criteria.site}
              onChange={(site) => setCriteria({ site })}
              placeholder={tr("allSites")}
              emptyLabel={tr("allSites")}
              allLabel={tr("allSites")}
            />
          </div>
        ) : null}
        <div className="grid w-full gap-2 sm:w-56">
          <Label htmlFor={`${id}-type`}>{t("type")}</Label>
          <SelectControl
            id={`${id}-type`}
            value={criteria.type}
            placeholder={t("allTypes")}
            emptyLabel={t("allTypes")}
            options={[
              { value: "", label: t("allTypes") },
              ...LEAVE_TYPES.map((type) => ({
                value: type,
                label: t(`types.${type}`),
              })),
            ]}
            onValueChange={(type) => setCriteria({ type })}
          />
        </div>
        <HrSearchField
          id={`${id}-search`}
          label={tr("search")}
          placeholder={tr("searchHint")}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, true)}
          className="grid w-full gap-2 sm:w-56"
        />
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
        {(_value, items) =>
          items.length === 0 ? (
            <EmptyState title={t("emptyQueue")} />
          ) : (
            <ul className="space-y-4">
              {items.map((item) => (
                <li key={item._id}>
                  <div className="space-y-2">
                    <ReviewItem item={item} />
                    <Button asChild variant="outline">
                      <Link
                        href={`/hr/leave/review/${encodeURIComponent(item._id)}`}
                      >
                        {t("openRecord")}
                      </Link>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </HrPagedState>
      <HrPager paging={paging} label={t("queuePagination")} />
    </section>
  );
}

/** Days from `today` to `from`: positive ahead, negative already started. */
export function daysUntil(today: string, from: string): number {
  return compareDates(from, today) >= 0
    ? inclusiveDayCount(today, from) - 1
    : -(inclusiveDayCount(from, today) - 1);
}

function StartsIn({ from }: { readonly from: string }) {
  const t = useTranslations("Hr.leave");
  const today = useHrAccess().today;
  if (!today) return null;
  const days = daysUntil(today, from);
  return (
    <span className="text-sm text-muted" data-testid="leave-review-starts">
      {days === 0
        ? t("startsToday")
        : days > 0
          ? t("startsIn", { days })
          : t("startedAgo", { days: -days })}
    </span>
  );
}

/**
 * The balance left once this request is decided and who else at the same
 * site is off on its dates, read live for this one request.
 */
type ReviewContextValue = Extract<
  RefValue<typeof hrRefs.leaveReviewContext>,
  { ok: true }
>;

/**
 * The live review context of one reviewable request: its loaded value,
 * or the refusal code, or neither while it loads.
 */
function useReviewContext(id: string, reviewable: boolean) {
  const outcome = useHrQuery(
    hrRefs.leaveReviewContext,
    reviewable ? { leaveRequestId: id } : "skip",
  );
  const context: ReviewContextValue | null =
    outcome?.ok && outcome.value.ok && outcome.value.overlap !== undefined
      ? outcome.value
      : null;
  const refused =
    outcome === undefined || context !== null
      ? null
      : outcome.ok && !outcome.value.ok
        ? outcome.value.code
        : "UNKNOWN";
  return { context, refused };
}

function ReviewContext({
  item,
  context,
}: {
  readonly item: Pick<QueueItem, "_id" | "status" | "days">;
  readonly context: ReviewContextValue;
}) {
  const t = useTranslations("Hr.leave");
  const balance = context.balance;
  const otherPending =
    balance === null ? 0 : Math.max(0, balance.reserved - item.days);
  const remaining =
    balance === null
      ? null
      : item.status === "CANCELLATION_REQUESTED"
        ? balance.granted - balance.used - balance.reserved + item.days
        : balance.granted - balance.used - balance.reserved;
  const { approved, pending, complete, self } = context.overlap;
  return (
    <dl
      className="grid gap-1 text-sm sm:grid-cols-2"
      data-testid="leave-review-context"
    >
      {balance !== null && remaining !== null ? (
        <div>
          <dt className="sr-only">{t("balanceLabel")}</dt>
          <dd className="text-text">
            {t(
              item.status === "CANCELLATION_REQUESTED"
                ? "balanceAfterCancel"
                : "balanceAfterApproval",
              { remaining: Math.max(0, remaining), granted: balance.granted },
            )}
            {otherPending > 0 && item.status !== "CANCELLATION_REQUESTED" ? (
              <span className="block text-xs text-muted">
                {t("balanceOtherPending", { days: otherPending })}
              </span>
            ) : null}
          </dd>
        </div>
      ) : null}
      <div>
        <dt className="sr-only">{t("overlapLabel")}</dt>
        <dd className={approved + pending > 0 ? "text-text" : "text-muted"}>
          {approved + pending === 0
            ? complete
              ? t("overlapNone")
              : t("overlapUnknown")
            : t(complete ? "overlap" : "overlapAtLeast", {
                count: approved + pending,
                approved,
                pending,
              })}
          {self === undefined ? null : (
            <span className="block text-xs text-muted">
              {t("overlapSelf", { status: self })}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}
function ReviewItem({ item }: { readonly item: QueueItem }) {
  const t = useTranslations("Hr.leave");
  const id = useId();
  const [reason, setReason] = useState("");
  const decide = useMutation(hrRefs.decideLeave);
  const write = useHrWrite(`leave-review:${item._id}`);
  const reviewable =
    item.status === "PENDING" || item.status === "CANCELLATION_REQUESTED";
  // A decision waits for its balance and overlap: no quick approval while
  // that context is loading or was refused. Once shown, quick decisions
  // stay available at any overlap: no business policy sets the site
  // threshold above which the full record must be opened, and a client gate
  // would not bind `decide`. That rule is held for a configured,
  // server-enforced policy (docs/operations/hr-foundation.md, Deferred).
  const { context, refused } = useReviewContext(item._id, reviewable);
  const held = reviewable && context === null;
  const locked = write.locked || held;
  useDraftGuard(
    reason !== "" && write.state.kind !== "SAVED",
    () => setReason(""),
    write.pending,
  );
  const decision = (value: "APPROVE" | "RETURN" | "CONFIRM_CANCEL" | "KEEP") =>
    void write.submit((requestId) =>
      decide({
        requestId,
        leaveRequestId: item._id,
        expectedVersion: item.version,
        decision: value,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    );
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-semibold text-text">
          {item.employeeName} · {item.employeeCode}
        </span>
        {item.status === "PENDING" ||
        item.status === "CANCELLATION_REQUESTED" ? (
          <StartsIn from={item.from} />
        ) : null}
      </p>
      {!reviewable ? null : context !== null ? (
        <ReviewContext item={item} context={context} />
      ) : refused !== null ? (
        <HrInlineError code={refused} />
      ) : (
        <p
          className="text-sm text-muted"
          role="status"
          data-testid="leave-review-context-loading"
        >
          {t("contextLoading")}
        </p>
      )}
      <LeaveRequestCard
        request={item}
        actions={
          item.status === "PENDING" ||
          item.status === "CANCELLATION_REQUESTED" ? (
            <div className="space-y-3">
              <FormField id={id} label={t("decisionReason")}>
                {(field) => (
                  <Input
                    {...field}
                    value={reason}
                    disabled={write.locked}
                    maxLength={1000}
                    onChange={(event) => setReason(event.target.value)}
                  />
                )}
              </FormField>
              {!["ANNUAL", "PERSONAL", "TRAINING"].includes(item.type) ? (
                <p className="text-xs text-muted">{t("statutoryReview")}</p>
              ) : null}
              <div className="flex flex-wrap gap-3">
                {item.status === "CANCELLATION_REQUESTED" ? (
                  <>
                    <Button
                      disabled={locked}
                      onClick={() => decision("CONFIRM_CANCEL")}
                    >
                      {t("confirmCancel")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={locked || reason.trim().length < 3}
                      onClick={() => decision("KEEP")}
                    >
                      {t("keep")}
                    </Button>
                  </>
                ) : item.status === "PENDING" ? (
                  <>
                    <Button
                      disabled={locked}
                      onClick={() => decision("APPROVE")}
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        locked ||
                        reason.trim().length < 3 ||
                        !["ANNUAL", "PERSONAL", "TRAINING"].includes(item.type)
                      }
                      onClick={() => decision("RETURN")}
                    >
                      {t("return")}
                    </Button>
                  </>
                ) : null}
              </div>
              <WriteFeedback
                state={write.state}
                onRetry={() => void write.retry()}
              />
            </div>
          ) : null
        }
      />
    </div>
  );
}

export function HrLeaveReviewDetailScreen({
  requestId,
}: {
  readonly requestId: string;
}) {
  const t = useTranslations("Hr.leave");
  return (
    <>
      <PageHeader
        title={t("reviewTitle")}
        summary={t("reviewSummary")}
        backFallbackHref={ROUTES.hrLeaveReview}
      />
      <HrGate code={HR_CODES.review}>
        <ReviewDetailContent requestId={requestId} />
      </HrGate>
    </>
  );
}
function ReviewDetailContent({ requestId }: { readonly requestId: string }) {
  const outcome = useQuery(hrRefs.leaveDetail, { leaveRequestId: requestId });
  return (
    <HrQueryState outcome={outcome}>
      {() =>
        outcome?.ok ? (
          outcome.value.ok ? (
            <div className="space-y-4">
              <ReviewItem
                item={{
                  ...outcome.value.request,
                  employeeName: outcome.value.employeeName,
                  employeeCode: outcome.value.employeeCode,
                }}
              />
              {outcome.value.canAdjust &&
              ["APPROVED", "CANCELLATION_REQUESTED"].includes(
                outcome.value.request.status,
              ) ? (
                <AdjustmentForm
                  key={requestId}
                  request={outcome.value.request}
                />
              ) : null}
            </div>
          ) : (
            <HrInlineError code={outcome.value.code} />
          )
        ) : null
      }
    </HrQueryState>
  );
}
function AdjustmentForm({ request }: { readonly request: LeaveRequest }) {
  const t = useTranslations("Hr.leave");
  const locale = useLocale();
  const id = useId();
  const adjust = useMutation(hrRefs.adjustLeave);
  const write = useHrWrite(`leave-adjust:${request._id}`);
  const [dates, setDates] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const reset = () => {
    setDates([]);
    setReason("");
  };
  useDraftGuard(dates.length > 0 || reason !== "", reset, write.pending);
  const finish = async () => {
    if (!dates.length || reason.trim().length < 3) return;
    const result = await write.submit((requestId) =>
      adjust({
        requestId,
        leaveRequestId: request._id,
        expectedVersion: request.version,
        restoreDates: [...dates],
        reason: reason.trim(),
      }),
    );
    if (result.kind === "SAVED") reset();
  };
  return (
    <Panel className="space-y-4">
      <SectionTitle>{t("adjust")}</SectionTitle>
      <p className="text-sm text-muted">{t("adjustHint")}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
        className="space-y-4"
      >
        <fieldset disabled={write.locked} className="space-y-3">
          <legend className="mb-2 text-sm font-semibold">
            {t("restoreDates")}
          </legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {request.dates.map((date) => (
              <label
                key={date}
                className="flex min-h-touch items-center gap-3 text-sm"
              >
                <CheckboxControl
                  checked={dates.includes(date)}
                  onChange={(event) => {
                    if (write.state.kind === "SAVED") write.reset();
                    setDates((previous) =>
                      event.target.checked
                        ? [...previous, date]
                        : previous.filter((item) => item !== date),
                    );
                  }}
                />
                {formatBusinessDate(date, locale)}
              </label>
            ))}
          </div>
          <FormField id={id} label={t("decisionReason")} required>
            {(field) => (
              <Input
                {...field}
                value={reason}
                maxLength={1000}
                onChange={(event) => {
                  if (write.state.kind === "SAVED") write.reset();
                  setReason(event.target.value);
                }}
              />
            )}
          </FormField>
        </fieldset>
        <Button
          type="submit"
          disabled={
            write.locked || dates.length === 0 || reason.trim().length < 3
          }
        >
          {t("saveAdjustment")}
        </Button>
        <WriteFeedback
          state={write.state}
          onRetry={() =>
            void write.retry().then((result) => {
              if (result.kind === "SAVED") reset();
            })
          }
        />
      </form>
    </Panel>
  );
}
