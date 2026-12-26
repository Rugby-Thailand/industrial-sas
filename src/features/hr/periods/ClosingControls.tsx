"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import { WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { PeriodTotals } from "./PeriodTotals";
import type { ClosingView } from "./preview";

/**
 * A staged close in progress. Whoever has the period open drives the build
 * (or discard) one server step at a time; each step is applied exactly once,
 * so concurrent tabs and retries are safe, and reopening the page resumes an
 * interrupted close. A prepared candidate is published only by its reviewer.
 */
export function ClosingControls({
  periodId,
  view,
}: {
  readonly periodId: string;
  readonly view: ClosingView;
}) {
  const t = useTranslations("Hr.period");
  const advance = useMutation(hrRefs.advanceClose);
  const publish = useMutation(hrRefs.publishClose);
  const cancel = useMutation(hrRefs.cancelClose);
  const { versionId, step } = view;
  const publishing = useHrWrite(`period:publish:${periodId}:${versionId}`);
  const cancelling = useHrWrite(`period:cancel:${periodId}:${versionId}`);
  usePendingGuard(publishing.pending || cancelling.pending);
  const working = view.state === "BUILDING" || view.state === "CANCELLING";
  const sent = useRef<string | null>(null);
  const drive = (force: boolean) => {
    if (!working) return;
    const key = `${versionId}:${step}`;
    if (!force && sent.current === key) return;
    sent.current = key;
    // A refused or lost step is harmless: the subscription shows the
    // current step and the next render (or Continue) sends that one.
    void advance({
      requestId: crypto.randomUUID(),
      periodId,
      versionId,
      step,
    }).catch(() => undefined);
  };
  useEffect(() => drive(false));
  if (working)
    return (
      <section
        id={FOCUS_TARGET_IDS.export}
        className="space-y-3 rounded-lg"
        aria-label={t("closeTitle", { version: view.version })}
        data-testid="hr-period-closing"
      >
        <p role="status" className="text-sm text-text">
          {view.state === "CANCELLING"
            ? t("closingDiscard")
            : t("closingProgress", {
                version: view.version,
                employees: view.employees,
                days: view.days,
              })}
        </p>
        <Button type="button" variant="outline" onClick={() => drive(true)}>
          {t("closingContinue")}
        </Button>
      </section>
    );
  const fingerprint = "fingerprint" in view ? view.fingerprint : undefined;
  const totals = "totals" in view ? view.totals : undefined;
  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closeTitle", { version: view.version })}
      data-testid="hr-period-prepared"
    >
      <p className="text-sm text-muted">
        {t("closingReady", { version: view.version })}
      </p>
      {totals === undefined ? null : <PeriodTotals view={{ totals }} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={
            publishing.locked || cancelling.pending || fingerprint === undefined
          }
          onClick={() =>
            void publishing.submit((requestId) =>
              publish({
                requestId,
                periodId,
                versionId,
                expectedFingerprint: fingerprint ?? "",
              }),
            )
          }
          data-testid="hr-period-publish"
        >
          <Lock aria-hidden="true" />
          {t("publishVersion", { version: view.version })}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={publishing.pending || cancelling.locked}
          onClick={() =>
            void cancelling.submit((requestId) =>
              cancel({ requestId, periodId, versionId }),
            )
          }
          data-testid="hr-period-cancel-close"
        >
          {t("cancelClose")}
        </Button>
      </div>
      <WriteFeedback
        state={publishing.state}
        onRetry={() => void publishing.retry()}
      />
      <WriteFeedback
        state={cancelling.state}
        onRetry={() => void cancelling.retry()}
      />
    </section>
  );
}
