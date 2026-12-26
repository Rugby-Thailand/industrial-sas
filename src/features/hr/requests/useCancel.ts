"use client";

import { useState } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { useHrWrite } from "../useHrWrite";
import type { MyRequest } from "./look";

/**
 * What taking a request back would do now: `WITHDRAW` ends it at once,
 * `ASK` needs an approver again, `KEEP` stops that second question.
 */
export type CancelStep = "WITHDRAW" | "ASK" | "KEEP";

export function cancelStep(item: MyRequest, today: string): CancelStep | null {
  if (item.status === "PENDING") return "WITHDRAW";
  if (item.source === "LEAVE")
    return item.status === "APPROVED" && item.from > today ? "ASK" : null;
  if (item.source === "CORRECTION") return null;
  switch (item.status) {
    case "RETURNED":
      return "WITHDRAW";
    case "CANCELLATION_REQUESTED":
      return "KEEP";
    case "APPROVED":
      // Days gone by were worked as approved, and paid money is back already.
      return (
        item.kind === "EXPENSE" || item.kind === "ADVANCE"
          ? item.paidDate === undefined
          : item.to >= today
      )
        ? "ASK"
        : null;
    default:
      return null;
  }
}

const intentOf = (item: MyRequest, employeeId: string): string =>
  item.source === "LEAVE"
    ? `leave-cancel:${employeeId}:${item.id}`
    : item.source === "CORRECTION"
      ? `correction-withdraw:${item.id}`
      : `request-cancel:${item.id}`;

/** Take one request back through the command of its kind, asked once. */
export function useCancel(item: MyRequest, employeeId: string, today: string) {
  const cancelLeave = useMutation(hrRefs.cancelLeave);
  const withdraw = useMutation(hrRefs.withdrawCorrection);
  const cancelRequest = useMutation(hrRefs.cancelRequest);
  const write = useHrWrite(intentOf(item, employeeId), undefined, item.version);
  usePendingGuard(write.pending);
  // The question is about the record as it was: a change since closes it.
  const [asked, setAsked] = useState<number | null>(null);
  const step = cancelStep(item, today);
  const send = (reason: string) => {
    const expectedVersion = item.version;
    const words = reason.trim() === "" ? {} : { reason: reason.trim() };
    void write
      .submit((requestId) =>
        item.source === "LEAVE"
          ? cancelLeave({
              requestId,
              leaveRequestId: item.id,
              expectedVersion,
              ...words,
            })
          : item.source === "CORRECTION"
            ? withdraw({
                requestId,
                correctionId: item.id,
                expectedVersion,
                ...words,
              })
            : cancelRequest({
                requestId,
                id: item.id,
                expectedVersion,
                ...words,
              }),
      )
      .then((result) => {
        if (result.kind === "SAVED") setAsked(null);
      });
  };
  const { kind } = write.state;
  return {
    step,
    write,
    failed: kind !== "IDLE" && kind !== "SAVED" && kind !== "PENDING",
    asking: step !== null && asked === item.version,
    ask: () => {
      write.reset();
      setAsked(item.version);
    },
    back: () => setAsked(null),
    send,
  };
}
