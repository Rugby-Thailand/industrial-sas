"use client";

import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/ui/PageHeader";
import { useQueryParams } from "@/lib/deepLink";
import { readReviewUrl } from "@/lib/navigation";

import { HrInlineError, useHrBack } from "./HrShared";
import { ReviewDetail } from "./ReviewDetail";
import { ReviewGate } from "./ReviewGate";

/**
 * One day of one person: what was planned and recorded, and the decision it
 * needs (`/hr/review?employee=…&date=…`). Team, Approvals, month end, search
 * and messages open it; the days themselves are listed on Team.
 */
export function HrReviewScreen() {
  const t = useTranslations("Hr.review");
  const back = useHrBack();
  const { selection, focus } = readReviewUrl(useQueryParams());
  return (
    <div className="max-w-3xl">
      <PageHeader compact title={t("title")} {...back} />
      <ReviewGate>
        {selection === undefined ? (
          <HrInlineError code="NOT_FOUND" />
        ) : (
          <ReviewDetail
            key={`${selection.employeeId}:${selection.date}`}
            employeeId={selection.employeeId}
            businessDate={selection.date}
            {...(focus === undefined ? {} : { focus })}
          />
        )}
      </ReviewGate>
    </div>
  );
}
