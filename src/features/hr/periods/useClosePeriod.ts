"use client";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrWrite } from "../useHrWrite";

/**
 * Closing a draft: ask once, then send. Up to 50 people close at once against
 * the fingerprint that was on screen; a larger workplace starts the staged
 * close, which asks again with its totals before anything is published.
 */
export function useClosePeriod({
  periodId,
  version,
  ready,
  fingerprint,
}: {
  readonly periodId: string;
  readonly version: number;
  /** Nothing blocks closing. */
  readonly ready: boolean;
  /** A complete preview's fingerprint; absent for a paged (large) draft. */
  readonly fingerprint: string | undefined;
}) {
  const close = useMutation(hrRefs.beginClose);
  const write = useHrWrite(`period:close:${periodId}:${version}`);
  const confirmation = useWorkflowStep(
    "periodClose",
    `hr-period-close:${periodId}:${version}`,
    ready && write.state.kind !== "SAVED",
    undefined,
    { blocked: write.pending, priority: 200 },
  );
  // Closing freezes a version: leave only after the server answers.
  usePendingGuard(write.pending);
  const send = () =>
    write.submit((requestId) =>
      close({
        requestId,
        periodId,
        ...(fingerprint === undefined
          ? {}
          : { expectedFingerprint: fingerprint }),
      }),
    );
  return { write, confirmation, send };
}
