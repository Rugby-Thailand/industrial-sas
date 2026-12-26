"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Panel } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import { formatBusinessDate } from "./format";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/PageHeader";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { TextLink } from "@/components/ui/TextLink";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import {
  HrGate,
  HrInlineError,
  HrQueryState,
  useHrBack,
  WriteFeedback,
} from "./HrShared";
import { HrPagedState, useHrPagedQuery, type HrPageRow } from "./HrPagedList";
import { LeaveRequestCard, type LeaveRequest } from "./LeaveScreen";
import { useHrWrite, type HrWriteState } from "./useHrWrite";

type QueueItem = HrPageRow<typeof hrRefs.leaveQueuePage>;
export function HrLeaveReviewScreen() {
  const t = useTranslations("Hr.leave");
  const back = useHrBack();
  return (
    <>
      <PageHeader
        title={t("reviewTitle")}
        helpText={t("reviewSummary")}
        {...back}
      >
        <TextLink href={ROUTES.hrApprovals}>{t("seeAll")}</TextLink>
      </PageHeader>
      <HrGate code={HR_CODES.review}>
        <ReviewContent />
      </HrGate>
    </>
  );
}
function ReviewContent() {
  const t = useTranslations("Hr.leave");
  // Every reviewable request is reachable a page at a time; the position
  // survives opening a request and coming Back.
  const { view, paging } = useHrPagedQuery(
    hrRefs.leaveQueuePage,
    {},
    "leave-review",
  );
  return (
    <section aria-label={t("reviewTitle")} className="space-y-4">
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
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
      <CursorPagination {...paging} label={t("queuePagination")} />
    </section>
  );
}
function ReviewItem({
  item,
  conflict,
}: {
  readonly item: QueueItem;
  readonly conflict?: string | null;
}) {
  const t = useTranslations("Hr.leave");
  const id = useId();
  const [reason, setReason] = useState("");
  const decide = useMutation(hrRefs.decideLeave);
  const write = useHrWrite(`leave-review:${item._id}`);
  const canDecide =
    item.status === "PENDING" || item.status === "CANCELLATION_REQUESTED";
  useDraftGuard(
    canDecide && reason !== "" && write.state.kind !== "SAVED",
    () => setReason(""),
    write.pending,
  );
  const clearSavedReason = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") setReason("");
  };
  const decision = (value: "APPROVE" | "RETURN" | "CONFIRM_CANCEL" | "KEEP") =>
    void write
      .submit((requestId) =>
        decide({
          requestId,
          leaveRequestId: item._id,
          expectedVersion: item.version,
          decision: value,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      )
      .then(clearSavedReason);
  return (
    <div className="space-y-2">
      <p className="font-semibold text-text">
        {item.employeeName} · {item.employeeCode}
      </p>
      <LeaveRequestCard
        request={item}
        hideDetailLink
        actions={
          canDecide ? (
            <div className="space-y-3">
              {conflict ? <HrInlineError code={conflict} /> : null}
              <FormField id={id} label={t("decisionReason")}>
                {(field) => (
                  <Input
                    {...field}
                    value={reason}
                    disabled={write.locked}
                    maxLength={1000}
                    onChange={(event) => {
                      if (write.state.kind === "SAVED") write.reset();
                      setReason(event.target.value);
                    }}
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
                      disabled={write.locked}
                      onClick={() => decision("CONFIRM_CANCEL")}
                    >
                      {t("confirmCancel")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={write.locked || reason.trim().length < 3}
                      onClick={() => decision("KEEP")}
                    >
                      {t("keep")}
                    </Button>
                  </>
                ) : item.status === "PENDING" ? (
                  <>
                    <Button
                      disabled={write.locked}
                      onClick={() => decision("APPROVE")}
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        write.locked ||
                        reason.trim().length < 3 ||
                        (!conflict &&
                          !["ANNUAL", "PERSONAL", "TRAINING"].includes(
                            item.type,
                          ))
                      }
                      onClick={() => decision("RETURN")}
                    >
                      {t("return")}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null
        }
      />
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(clearSavedReason)}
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
        helpText={t("reviewSummary")}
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
                key={outcome.value.request._id}
                conflict={outcome.value.conflict}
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
      <SectionHeader title={t("adjust")} helpText={t("adjustHint")} />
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
