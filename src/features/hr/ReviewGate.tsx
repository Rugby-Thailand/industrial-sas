"use client";

import { useContext, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { StandsInForTime } from "@/components/shell/entryCounts";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { HR_CODES } from "@/lib/navigation";

import { HrGate } from "./HrShared";

/**
 * Whether the reader may see and settle a team's time: they hold Team review,
 * or look after the team of somebody who does and is away today. Undefined
 * until the second is known. The server decides (`convex/hr/reach.ts`).
 */
export function useReviewsTime(): boolean | undefined {
  const { permissions } = useHrAccess();
  const standsIn = useContext(StandsInForTime);
  return (
    permissions.includes(HR_CODES.review) ||
    (permissions.includes(HR_CODES.self) && standsIn)
  );
}

/** `HrGate` for the time of a team, open to a stand-in as well. */
export function ReviewGate({ children }: { readonly children: ReactNode }) {
  const { status } = useHrAccess();
  const reviews = useReviewsTime();
  if (status === "READY" && reviews === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  return (
    <HrGate code={reviews ? [HR_CODES.review, HR_CODES.self] : HR_CODES.review}>
      {children}
    </HrGate>
  );
}
