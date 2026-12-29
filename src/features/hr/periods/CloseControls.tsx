"use client";

import { ArrowRight, Lock } from "lucide-react";
import { useTranslations } from "next-intl";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/i18n/navigation";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  FOCUS_TARGET_IDS,
  HR_CODES,
  hrReviewPath,
  teamToFixPath,
} from "@/lib/navigation";

import { useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import type { CloseFailure, PeriodRow } from "./preview";
import { useClosePeriod } from "./useClosePeriod";

const BLOCKER_KEYS = new Set([
  "PERIOD_INCLUDES_FUTURE",
  "PERIOD_SHIFT_UNFINISHED",
  "PERIOD_NOT_READY",
  "PERIOD_EMPTY",
]);

export function CloseControls({
  periodId,
  version,
  blocker,
  fingerprint,
  rows,
}: {
  readonly periodId: string;
  readonly version: number;
  readonly blocker: string | null;
  /** A complete preview's fingerprint; absent for a paged (large) draft. */
  readonly fingerprint?: string;
  readonly rows: readonly PeriodRow[];
}) {
  const t = useTranslations("Hr.period");
  const message = useHrError();
  const canReview = useHrCan(HR_CODES.review);
  const { write, confirmation, send } = useClosePeriod({
    periodId,
    version,
    ready: blocker === null,
    fingerprint,
  });
  const confirming = confirmation.active;
  // Open days are resolved in Review: go straight to the first one.
  const firstOpen = rows.find((row) => row.status === "EXCEPTION");
  const reviewHref =
    blocker === "PERIOD_NOT_READY" && canReview
      ? firstOpen === undefined
        ? teamToFixPath
        : hrReviewPath({
            employeeId: firstOpen.employeeId,
            date: firstOpen.businessDate,
          })
      : null;
  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closeTitle", { version })}
    >
      {blocker === null ? (
        <p className="text-sm text-muted">
          {t(fingerprint === undefined ? "pagedReadyHint" : "readyHint")}
        </p>
      ) : (
        <Notice
          tone="warning"
          role="status"
          title={message(blocker)}
          {...(BLOCKER_KEYS.has(blocker)
            ? { body: t(`blocker.${blocker}`) }
            : {})}
          testId="hr-period-blocker"
          action={
            reviewHref === null ? null : (
              <Button asChild>
                <Link href={reviewHref} data-testid="hr-period-review">
                  {t("reviewOpen")}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            )
          }
        />
      )}
      {blocker !== null ? null : (
        <div className="flex flex-wrap items-center gap-3">
          {confirming ? (
            <>
              <Button
                type="button"
                disabled={write.locked}
                onClick={() => void send()}
                data-testid="hr-period-close-confirm"
              >
                <Lock aria-hidden="true" />
                {t("closeConfirm", { version })}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={write.pending}
                onClick={confirmation.back}
              >
                {t("keepDraft")}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              onClick={confirmation.enter}
              data-testid="hr-period-close"
            >
              <Lock aria-hidden="true" />
              {t("close")}
            </Button>
          )}
        </div>
      )}
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </section>
  );
}

export function DiscardRevision({
  periodId,
  revisionKey,
  version,
}: {
  readonly periodId: string;
  readonly revisionKey: string;
  readonly version: number;
}) {
  const t = useTranslations("Hr.period");
  const discard = useMutation(hrRefs.discardRevision);
  const write = useHrWrite(`period:discard:${periodId}:${revisionKey}`);
  usePendingGuard(write.pending);
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">
        {t("discardRevisionHint", { version })}
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={write.locked}
        onClick={() =>
          void write.submit((requestId) =>
            discard({ requestId, periodId, revisionKey }),
          )
        }
      >
        {t("discardRevision", { version })}
      </Button>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </div>
  );
}

/** Why the last close attempt was discarded, with the day to fix first. */
export function CloseFailureNotice({
  failure,
}: {
  readonly failure: CloseFailure;
}) {
  const t = useTranslations("Hr.period");
  const message = useHrError();
  const canReview = useHrCan(HR_CODES.review);
  const reviewHref =
    failure.code === "PERIOD_NOT_READY" && canReview
      ? failure.employeeId === undefined || failure.businessDate === undefined
        ? teamToFixPath
        : hrReviewPath({
            employeeId: failure.employeeId,
            date: failure.businessDate,
          })
      : null;
  return (
    <Notice
      tone="warning"
      role="status"
      title={t("closeFailed")}
      body={message(failure.code)}
      testId="hr-period-close-failed"
      action={
        reviewHref === null ? null : (
          <Button asChild>
            <Link href={reviewHref}>
              {t("reviewOpen")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        )
      }
    />
  );
}
