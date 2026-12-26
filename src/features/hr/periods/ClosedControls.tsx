"use client";

import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { downloadCsv } from "@/lib/csv";
import { FOCUS_TARGET_IDS } from "@/lib/navigation";

import { ReasonField } from "../CorrectionForm";
import { WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

type ExportSend = ReturnType<typeof useMutation<typeof hrRefs.exportCsv>>;
type ExportOutcome = Awaited<ReturnType<ExportSend>>;

/**
 * Every part of a version's CSV, joined in order. Each part is its own
 * audited command whose ID derives from the first, so a retried download
 * replays the same parts instead of recording new ones.
 */
async function exportAllParts(
  exportCsv: ExportSend,
  requestId: string,
  versionId: string,
): Promise<ExportOutcome> {
  const first = await exportCsv({ requestId, versionId });
  const firstValue = (first as { ok: boolean; value?: Record<string, unknown> })
    .value;
  if (!first.ok || firstValue?.written !== true || firstValue.isDone !== false)
    return first;
  let content = String(firstValue.content ?? "");
  let cursor = String(firstValue.continueCursor ?? "");
  for (let part = 2; ; part += 1) {
    const next = await exportCsv({
      requestId: `${requestId}-p${part}`,
      versionId,
      cursor,
    });
    const value = (next as { ok: boolean; value?: Record<string, unknown> })
      .value;
    if (!next.ok || value?.written !== true) return next;
    content += String(value.content ?? "");
    if (value.isDone !== false) break;
    cursor = String(value.continueCursor ?? "");
  }
  return {
    ...first,
    value: { ...firstValue, content, isDone: true },
  } as ExportOutcome;
}

export function ClosedControls({
  periodId,
  versionId,
  version,
  revisable,
  canExport,
}: {
  readonly periodId: string;
  readonly versionId: string;
  readonly version: number;
  /** The newest version, for somebody who closes periods. */
  readonly revisable: boolean;
  readonly canExport: boolean;
}) {
  const t = useTranslations("Hr.period");
  const exportCsv = useMutation(hrRefs.exportCsv);
  const revise = useMutation(hrRefs.startRevision);
  const exporting = useHrWrite<{ fileName: string; content: string }>(
    `period:export:${versionId}`,
  );
  const revising = useHrWrite(`period:revise:${periodId}:${version}`);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [showRevise, setShowRevise] = useState(false);
  // A typed revision reason survives version switches, search and links
  // unless discarded, whether or not its section is open; an export or
  // revision in flight must settle first.
  useDraftGuard(
    reason.trim() !== "" && revising.state.kind !== "SAVED",
    () => {
      setReason("");
      setReasonError(undefined);
      setShowRevise(false);
    },
    exporting.pending || revising.pending,
  );

  const download = async () => {
    deliver(
      await exporting.submit((requestId) =>
        exportAllParts(exportCsv, requestId, versionId),
      ),
    );
  };
  const deliver = (
    result: HrWriteState<{ fileName: string; content: string }>,
  ) => {
    if (
      result.kind === "SAVED" &&
      result.value.fileName &&
      result.value.content
    )
      downloadCsv(result.value.fileName, result.value.content);
  };

  const startRevision = async () => {
    if (reason.trim().length < 3) {
      setReasonError(t("revisionReasonRequired"));
      return;
    }
    setReasonError(undefined);
    await revising.submit((requestId) =>
      revise({ requestId, periodId, reason: reason.trim() }),
    );
  };

  return (
    <section
      id={FOCUS_TARGET_IDS.export}
      className="space-y-3 rounded-lg"
      aria-label={t("closedTitle", { version })}
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={!canExport || exporting.pending}
          onClick={() => void download()}
          data-testid="hr-period-export"
        >
          <Download aria-hidden="true" />
          {t("exportVersion", { version })}
        </Button>
        {canExport ? null : (
          <p className="text-sm text-muted">{t("exportDenied")}</p>
        )}
      </div>
      <WriteFeedback
        state={exporting.state}
        onRetry={() => void exporting.retry().then(deliver)}
        saved={
          <p role="status" className="text-sm font-semibold text-success">
            {t("exported")}
          </p>
        }
      />
      {revisable ? (
        // Stays mounted while closed, so a typed reason and its guard remain.
        <Disclosure
          plain
          keepMounted
          label={t("revise")}
          open={showRevise}
          onToggle={setShowRevise}
          className="border-t border-border"
          contentClassName="space-y-3"
          testId="hr-period-revise"
        >
          <p className="text-sm text-muted">{t("reviseIntro")}</p>
          <ReasonField
            label={t("revisionReasonLabel")}
            value={reason}
            onChange={setReason}
            error={reasonError}
            disabled={revising.locked}
          />
          <Button
            type="button"
            variant="outline"
            disabled={revising.pending}
            onClick={() => void startRevision()}
            data-testid="hr-period-revise-confirm"
          >
            {t("reviseConfirm", { version: version + 1 })}
          </Button>
          <WriteFeedback
            state={revising.state}
            onRetry={() => void revising.retry()}
          />
        </Disclosure>
      ) : null}
    </section>
  );
}
