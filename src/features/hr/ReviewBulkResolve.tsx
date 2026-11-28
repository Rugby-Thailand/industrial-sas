"use client";

import { useMutation } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";

import { ReasonField } from "./CorrectionForm";
import { formatBusinessDate } from "./format";
import { useDialogCompletion } from "./HrOrgShared";
import { HrInlineError, useHrError, WriteFeedback } from "./HrShared";
import { useHrWrite } from "./useHrWrite";

/** One listed day with no attendance record, at the revision on screen. */
export interface BulkDay {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly employeeCode: string;
  readonly businessDate: string;
  readonly revision: number;
}
type Disposition = "ABSENT" | "NONWORKING";
type Review = {
  readonly disposition: Disposition;
  readonly days: readonly BulkDay[];
};

export const bulkKey = (day: {
  readonly employeeId: string;
  readonly businessDate: string;
}) => `${day.employeeId}:${day.businessDate}`;

/**
 * The selected missing-record days of the Open queue and their shared
 * decision (UX-031): mark them absent or non-working with one reason,
 * reviewed in a shared Dialog that lists exactly the affected days. Worked
 * days still need per-day times in the day detail. The Dialog owns its Back
 * entry, protects its reason draft and pending write, and consumes its
 * entry after the batch is certified.
 */
export function BulkResolveBar({
  days,
  onClear,
}: {
  readonly days: readonly BulkDay[];
  readonly onClear: () => void;
}) {
  const t = useTranslations("Hr.review");
  // The exact days reviewed, captured when the dialog opens. The last
  // snapshot is kept after a dismissal so native Forward reopens the same
  // review; a certified batch forgets it, so its command never returns.
  const [review, setReview] = useState<Review | null>(null);
  const last = useRef<Review | null>(null);
  const [pending, setPending] = useState(false);
  const dialog = useRef<DialogCompletionHandle>(null);
  const completed = useDialogCompletion(pending, dialog, () => {
    last.current = null;
    setReview(null);
    onClear();
  });
  const open = (disposition: Disposition) => {
    last.current = { disposition, days: [...days] };
    setReview(last.current);
  };
  return (
    <>
      {days.length > 0 ? (
        <div
          role="group"
          aria-label={t("bulkLabel")}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-raised p-3"
          data-testid="hr-review-bulk"
        >
          <span className="text-sm font-semibold text-text" role="status">
            {t("bulkSelected", { count: days.length })}
          </span>
          <Button size="sm" onClick={() => open("ABSENT")}>
            {t("bulkAbsent")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => open("NONWORKING")}
          >
            {t("bulkNonworking")}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClear}>
            {t("bulkClear")}
          </Button>
        </div>
      ) : null}
      <Dialog
        open={review !== null}
        onOpenChange={(next) => setReview(next ? last.current : null)}
        backPending={pending}
        completionRef={dialog}
      >
        <DialogContent closeLabel={t("bulkClose")} size="md">
          {review === null ? null : (
            <BulkResolveForm
              key={`${review.disposition}:${review.days.map(bulkKey).join("|")}`}
              review={review}
              onPending={setPending}
              onSaved={completed}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function BulkResolveForm({
  review,
  onPending,
  onSaved,
}: {
  readonly review: Review;
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.review");
  const locale = useLocale();
  const message = useHrError();
  const [reason, setReason] = useState("");
  const dispose = useMutation(hrRefs.disposeDays);
  const requested = review.days.map((day) => ({
    employeeId: day.employeeId,
    businessDate: day.businessDate,
    expectedRevision: day.revision,
  }));
  // Which ticked days still qualify, live. The command stays atomic: it
  // sends exactly the eligible days, and anything that changes meanwhile
  // refuses the whole batch and updates this list.
  const preview = useHrQuery(hrRefs.disposeDaysPreview, { days: requested });
  const checked =
    preview?.ok && preview.value.ok
      ? new Map(
          preview.value.days.map((day) => [
            bulkKey(day),
            day.eligible ? null : "code" in day ? day.code : "UNKNOWN",
          ]),
        )
      : null;
  const previewRefused =
    preview?.ok && !preview.value.ok ? preview.value.code : null;
  const eligible =
    checked === null
      ? []
      : review.days.filter((day) => checked.get(bulkKey(day)) === null);
  const skipped = checked === null ? 0 : review.days.length - eligible.length;
  const write = useHrWrite<{ written: true; count: number }>(
    `review-bulk:${review.disposition}:${review.days.map(bulkKey).join("|")}`,
  );
  // A typed reason is this dialog's own unfinished form: dismissing asks.
  useDraftGuard(
    reason !== "" && write.state.kind !== "SAVED",
    () => setReason(""),
    write.pending,
  );
  const send = async () => {
    if (reason.trim().length < 3 || write.locked || eligible.length === 0)
      return;
    const days = eligible.map((day) => ({
      employeeId: day.employeeId,
      businessDate: day.businessDate,
      expectedRevision: day.revision,
    }));
    onPending(true);
    const result = await write.submit((requestId) =>
      dispose({
        requestId,
        disposition: review.disposition,
        reason: reason.trim(),
        days,
      }),
    );
    onPending(false);
    if (result.kind === "SAVED") onSaved();
  };
  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {t(
            review.disposition === "ABSENT"
              ? "bulkTitleAbsent"
              : "bulkTitleNonworking",
            { count: review.days.length },
          )}
        </DialogTitle>
        <DialogDescription>{t("bulkHint")}</DialogDescription>
      </DialogHeader>
      <ul
        aria-label={t("bulkDays")}
        className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border"
      >
        {review.days.map((day) => {
          const skip = checked?.get(bulkKey(day)) ?? null;
          return (
            <li
              key={bulkKey(day)}
              className={`px-3 py-2 text-sm ${skip === null ? "" : "text-muted"}`}
            >
              <span className="font-medium">{day.employeeName}</span>
              <span className="text-muted"> · {day.employeeCode} · </span>
              <span>
                {formatBusinessDate(day.businessDate, locale, {
                  weekday: true,
                  short: true,
                })}
              </span>
              {skip === null ? null : (
                <span className="block text-xs">
                  {t("bulkSkip", { reason: message(skip) })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {previewRefused !== null ? (
        <HrInlineError code={previewRefused} />
      ) : checked === null ? (
        <p className="text-sm text-muted" role="status">
          {t("bulkChecking")}
        </p>
      ) : skipped > 0 ? (
        <p className="text-sm text-text" role="status">
          {t("bulkSkipped", { count: skipped })}
        </p>
      ) : null}
      <fieldset disabled={write.locked} className="space-y-3">
        <ReasonField
          label={t("bulkReason")}
          value={reason}
          onChange={(value) => {
            if (write.state.kind !== "IDLE" && !write.pending) write.reset();
            setReason(value);
          }}
        />
      </fieldset>
      <WriteFeedback
        state={write.state}
        onRetry={() =>
          void (async () => {
            onPending(true);
            const result = await write.retry();
            onPending(false);
            if (result.kind === "SAVED") onSaved();
          })()
        }
      />
      <DialogFooter>
        {/* The Dialog's own dismissal: it asks before discarding a typed
            reason and consumes this foreground's history entry. */}
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={write.pending}>
            {t("bulkCancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={
            write.locked || reason.trim().length < 3 || eligible.length === 0
          }
          pending={write.pending}
        >
          {t(
            review.disposition === "ABSENT"
              ? "bulkConfirmAbsent"
              : "bulkConfirmNonworking",
            { count: eligible.length },
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
