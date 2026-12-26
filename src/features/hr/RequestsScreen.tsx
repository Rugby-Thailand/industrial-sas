"use client";

import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES, hrDayPath } from "@/lib/navigation";

import { formatBusinessDate } from "./format";
import {
  CorrectionBadge,
  HrCorrectionTimeline,
  HrGate,
  HrInlineError,
  TimeText,
} from "./HrShared";

/** One time fix with its history (`/hr/requests/[requestId]`). */
export function HrRequestDetailScreen({
  requestId,
}: {
  readonly requestId: string;
}) {
  const t = useTranslations("Hr.requests");
  return (
    <>
      <PageHeader
        title={t("detailTitle")}
        helpText={t("detailSummary")}
        backFallbackHref={ROUTES.hrRequests}
      />
      <HrGate code={HR_CODES.self}>
        <RequestDetail requestId={requestId} />
      </HrGate>
    </>
  );
}

function RequestDetail({ requestId }: { readonly requestId: string }) {
  // The view shows no clock-derived field, so it needs no minute refresh.
  const outcome = useHrQuery(
    hrRefs.requestDetail,
    { correctionId: requestId },
    false,
  );
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) => <RequestDetailView result={value} />}
    </OutcomeGate>
  );
}

function RequestDetailView({
  result,
}: {
  readonly result: RefValue<typeof hrRefs.requestDetail>;
}) {
  const t = useTranslations("Hr.requests");
  const locale = useLocale();
  if (!result.ok) return <HrInlineError code={result.code} />;
  return (
    <Panel className="space-y-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-semibold text-text">
          {formatBusinessDate(result.businessDate, locale, { weekday: true })}
        </p>
        <CorrectionBadge status={result.detail.status} />
      </div>
      <p className="text-sm wrap-anywhere whitespace-pre-wrap text-text">
        {result.detail.reason}
      </p>
      <DescriptionList
        items={[
          {
            id: "proposed",
            label: t("proposed"),
            value: (
              <>
                <TimeText
                  at={result.detail.proposedStartAt}
                  timeZone={result.timezone}
                />{" "}
                –{" "}
                <TimeText
                  at={result.detail.proposedEndAt}
                  timeZone={result.timezone}
                />
              </>
            ),
          },
        ]}
      />
      {result.detail.status === "PENDING" && result.detail.stale ? (
        <Notice tone="warning" title={t("stale")} />
      ) : null}
      <HrCorrectionTimeline
        entries={result.detail.history}
        timezone={result.timezone}
      />
      <Button asChild variant="outline">
        <Link href={hrDayPath(result.businessDate)}>
          {t("openDay")}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </Panel>
  );
}
