"use client";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { HR_CODES } from "@/lib/navigation";

import { HrInlineError } from "../HrShared";
import { ClosedControls } from "./ClosedControls";
import { ClosingControls } from "./ClosingControls";
import type { PeriodPreview } from "./preview";

/**
 * What can be done with a period that is no longer a plain draft: follow a
 * staged close to its end, or download and correct a closed version.
 */
export function PeriodStep({
  preview: { period, view },
}: {
  readonly preview: PeriodPreview;
}) {
  const canExport = useHrCan(HR_CODES.export);
  const canClose = useHrCan(HR_CODES.close);
  if (view.kind === "CLOSING")
    return view.state === "UNAVAILABLE" ? (
      <HrInlineError code="PERIOD_CLOSE_UNAVAILABLE" />
    ) : (
      <ClosingControls periodId={period.id} view={view} />
    );
  if (view.kind === "CLOSED")
    return (
      <ClosedControls
        periodId={period.id}
        versionId={view.versionId}
        version={view.version}
        revisable={
          canClose &&
          view.version === period.latestClosedVersion &&
          period.status === "CLOSED"
        }
        canExport={canExport}
      />
    );
  return null;
}
