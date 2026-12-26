"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrClockRefresh, useHrQuery } from "@/hooks/useHrQuery";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { HrGate, HrInlineError } from "../HrShared";
import { RequestFacts, RequestPast } from "../requests/RequestStory";
import { ApprovalList } from "./ApprovalList";
import { GiveBack } from "./GiveBack";
import { useItemWords } from "./useItemWords";

type Review = Extract<
  RefValue<typeof hrRefs.leaveReview>,
  { readonly ok: true }
>;

/**
 * One leave request of somebody else, which links in messages and answers
 * open (`/hr/leave/review/[id]`). While it waits for the reader it is the row
 * of the approvals page; after that it says what became of it.
 */
export function HrLeaveReviewScreen({
  requestId,
}: {
  readonly requestId: string;
}) {
  const t = useTranslations("Hr.leaveReview");
  return (
    <div className="max-w-3xl">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.hrApprovals}
      />
      <HrGate code={HR_CODES.self}>
        <Load key={requestId} id={requestId} />
      </HrGate>
    </div>
  );
}

function Load({ id }: { readonly id: string }) {
  const { today = "" } = useHrAccess();
  const outcome = useHrQuery(
    hrRefs.leaveReview,
    today === "" ? "skip" : { id, today },
    false,
  );
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) =>
        value.ok ? (
          <Leave review={value} />
        ) : (
          <HrInlineError code={value.code} />
        )
      }
    </OutcomeGate>
  );
}

function Leave({ review }: { readonly review: Review }) {
  const { employee, waiting, conflict, timezone, today } = review;
  const now = useHrClockRefresh(true);
  const words = useItemWords({ timezone, today, now });
  const decided = useRef<HTMLDivElement>(null);
  // The answer was given here: the focus goes on to what became of it.
  const waited = useRef(waiting !== null);
  useEffect(() => {
    if (waited.current && waiting === null) decided.current?.focus();
    waited.current = waiting !== null;
  }, [waiting]);
  return (
    <article className="space-y-5">
      {waiting === null ? (
        <div
          ref={decided}
          tabIndex={-1}
          className="space-y-2 focus:outline-none"
        >
          <p className="flex min-w-0 items-center gap-2 text-sm leading-6 text-text">
            <EntityAvatar name={employee.displayName} size="sm" />
            <span className="min-w-0 wrap-anywhere">
              {employee.displayName}
              <span className="text-muted"> · {employee.code}</span>
            </span>
          </p>
          <RequestFacts story={review} />
        </div>
      ) : (
        <div>
          {conflict === null ? null : <HrInlineError code={conflict} />}
          <ApprovalList
            items={[waiting]}
            words={words}
            timezone={timezone}
            canMove={false}
            opened
          />
        </div>
      )}
      {review.canGiveBack && review.leave !== null ? (
        <GiveBack
          id={review.item.id}
          version={review.item.version}
          dates={review.leave.dates}
        />
      ) : null}
      <RequestPast story={review} />
    </article>
  );
}
