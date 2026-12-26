"use client";

import { useEffect, useMemo, useState } from "react";

import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrWrite } from "../useHrWrite";
import type { SelfLeave } from "./LeaveFields";

/** The leave year of today, which the server knows without a date. */
const NOW = "";

export type Allowance =
  /** Nothing to get ready, or nothing the person has to know about. */
  | { readonly kind: "READY" }
  | { readonly kind: "WORKING" }
  /** Only somebody else can help: their approver first, or HR. */
  | { readonly kind: "REFUSED"; readonly who: "approver" | "hr" }
  /** The answer got lost on the way. */
  | { readonly kind: "LOST"; readonly retry: () => void };

/**
 * Leave days exist per leave year, and somebody has to open each new one. The
 * form does so by itself, once for each year a request needs; the days left
 * follow through the queries that are already live.
 */
export function useAllowance(
  leave: SelfLeave,
  active: boolean,
  /** The first day of a leave the server has no leave year for. */
  missing: string | null,
): Allowance {
  const renew = useMutation(hrRefs.renewLeaveEntitlements);
  /** What the server said for each year asked for: null when it is ready. */
  const [answers, setAnswers] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const behind =
    leave.gate === "OPENING_BALANCE_REQUIRED" ||
    leave.accounts.some((account) => account.rolloverPending);
  // This year comes first: the next one is counted from it.
  const need = !active
    ? null
    : behind && !answers.has(NOW)
      ? NOW
      : missing !== null && missing >= leave.today && !answers.has(missing)
        ? missing
        : null;
  const asked = need ?? missing ?? NOW;
  const recovery = useMemo(() => {
    const payload = asked === NOW ? {} : { asOf: asked };
    return {
      // The name of the command already says which year it is for.
      decode: () => payload,
      send: (year: typeof payload, requestId: string) =>
        renew({ requestId, ...year }),
    };
  }, [asked, renew]);
  const write = useHrWrite(
    `leave-renewal:${leave.employeeId}${asked === NOW ? "" : `:${asked}`}`,
    recovery,
  );
  const { submitCommand, retry } = write;
  const settle = (year: string, result: Awaited<ReturnType<typeof retry>>) => {
    const answer =
      result.kind === "SAVED" || result.kind === "RECONCILED"
        ? null
        : result.kind === "REFUSED"
          ? result.code
          : result.kind === "DENIED"
            ? "DENIED"
            : undefined;
    if (answer !== undefined)
      setAnswers((now) => new Map(now).set(year, answer));
  };
  useEffect(() => {
    if (need === null) return;
    void submitCommand(need === NOW ? {} : { asOf: need }).then((result) =>
      settle(need, result),
    );
  }, [need, submitCommand]);

  if (write.state.kind === "UNCERTAIN" && (missing !== null || behind))
    return {
      kind: "LOST",
      retry: () => void retry().then((result) => settle(asked, result)),
    };
  if (need !== null) return { kind: "WORKING" };
  if (missing === null || !active) return { kind: "READY" };
  const refused = answers.get(missing) ?? answers.get(NOW);
  return {
    kind: "REFUSED",
    who: refused === "ANNUAL_ROLLOVER_PENDING_RESERVATIONS" ? "approver" : "hr",
  };
}
