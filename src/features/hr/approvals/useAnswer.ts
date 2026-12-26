"use client";

import { useMutation } from "convex/react";

import { hrRefs } from "@/lib/convex/hrApi";

import { verbsOf, type Answer, type InboxItem } from "./items";

export type Send = (requestId: string) => Promise<unknown>;

/** The name an answer is remembered by until its outcome is known. */
export function intentOf(item: InboxItem): string {
  switch (item.source) {
    case "REQUEST":
      return verbsOf(item) === "CANCELLATION"
        ? `request-cancellation:${item.id}`
        : `request-decide:${item.id}`;
    case "LEAVE":
      return `leave-review:${item.id}`;
    case "CORRECTION":
      return `decision:${item.id}`;
    case "ACCESS":
      return `access-change:${item.id}`;
  }
}

/** Access commands say `ok` twice where HR's say `written`. */
async function written(answer: Promise<unknown>) {
  const outcome = (await answer) as {
    readonly ok: boolean;
    readonly value?: { readonly ok: boolean; readonly code?: string };
  };
  if (!outcome.ok || outcome.value === undefined) return outcome;
  return {
    ok: true,
    value: outcome.value.ok
      ? { written: true }
      : { written: false, error: { code: outcome.value.code } },
  };
}

/** The command that gives an answer. The server checks everything again. */
export function useAnswer(): (
  item: InboxItem,
  answer: Answer,
  reason: string,
) => Send {
  const request = useMutation(hrRefs.decideRequest);
  const cancellation = useMutation(hrRefs.decideRequestCancellation);
  const leave = useMutation(hrRefs.decideLeave);
  const leaveStep = useMutation(hrRefs.decideLeaveStep);
  const correction = useMutation(hrRefs.decideCorrection);
  const access = useMutation(hrRefs.decideAccessChange);
  return (item, answer, reason) => {
    const yes = answer === "YES";
    const because = reason.trim() === "" ? {} : { reason: reason.trim() };
    switch (item.source) {
      case "REQUEST":
        return (requestId) =>
          verbsOf(item) === "CANCELLATION"
            ? cancellation({
                requestId,
                id: item.id,
                confirm: yes,
                expectedVersion: item.version,
                ...because,
              })
            : request({
                requestId,
                id: item.id,
                outcome: yes
                  ? "APPROVED"
                  : answer === "RETURN"
                    ? "RETURNED"
                    : "REJECTED",
                expectedVersion: item.version,
                ...because,
              });
      case "LEAVE": {
        // Leave with a flow of its own is decided one step at a time.
        const decide = item.hasSteps ? leaveStep : leave;
        return (requestId) =>
          decide({
            requestId,
            leaveRequestId: item.id,
            expectedVersion: item.version,
            decision:
              verbsOf(item) === "CANCELLATION"
                ? yes
                  ? "CONFIRM_CANCEL"
                  : "KEEP"
                : yes
                  ? "APPROVE"
                  : answer,
            ...because,
          });
      }
      case "CORRECTION":
        return (requestId) =>
          correction({
            requestId,
            correctionId: item.id,
            expectedVersion: item.version,
            decision: yes ? "CERTIFY" : "RETURN",
            ...because,
          });
      case "ACCESS":
        return (requestId) =>
          written(
            access({
              requestId,
              approvalId: item.id,
              decision: yes ? "APPROVE" : "REJECT",
            }),
          );
    }
  };
}
