"use client";

import { useMutation } from "convex/react";
import { useState } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";

import {
  useHrClockWrite,
  type HrClockCommand,
  type HrWriteState,
} from "../useHrWrite";
import type { ClockProof } from "./clockProof";

export type TodayValue = RefValue<typeof hrRefs.today>;
/** A day the person may work on: linked, active and in a known timezone. */
export type LiveToday = Extract<TodayValue, { readonly nextAction: string }>;

export interface ClockReceipt {
  readonly occurredAt?: number;
  readonly businessDate?: string;
  readonly kind?: "CLOCK_IN" | "CLOCK_OUT";
}

type ClockResult = HrWriteState<ClockReceipt>;

/**
 * One tap on the clock: sent once, and after a lost connection checked again
 * with the same request instead of sent as a new one.
 */
export function useClock(today: LiveToday) {
  const clockIn = useMutation(hrRefs.clockIn);
  const clockOut = useMutation(hrRefs.clockOut);
  const employee = today.employee.id;
  async function send(command: HrClockCommand) {
    const outcome = await (command.kind === "CLOCK_IN" ? clockIn : clockOut)({
      requestId: command.requestId,
      expectedBusinessDate: command.expectedBusinessDate,
      ...(command.proof === undefined ? {} : { proof: command.proof }),
    });
    if (
      outcome.ok &&
      outcome.value.written === true &&
      (outcome.value.kind !== command.kind ||
        outcome.value.businessDate !== command.expectedBusinessDate ||
        typeof outcome.value.occurredAt !== "number" ||
        !Number.isFinite(outcome.value.occurredAt))
    )
      return undefined;
    return outcome;
  }
  const clock = useHrClockWrite<ClockReceipt>(
    employee,
    today.businessDate,
    send,
  );
  // Leaving cannot cancel a clock write: hold search, AI and links until
  // the server answers, like every other HR write.
  usePendingGuard(clock.pending);
  const [kept, setKept] = useState<{
    readonly employee: string;
    readonly receipt: ClockReceipt;
  } | null>(null);
  // A shared command can settle after remount, without this view's callback.
  const own = clock.pending
    ? null
    : clock.state.kind === "SAVED"
      ? clock.state.value
      : kept?.employee === employee
        ? kept.receipt
        : null;
  const finish = (result: ClockResult) => {
    if (result.kind === "SAVED") setKept({ employee, receipt: result.value });
    return result;
  };
  const action =
    clock.command?.kind ??
    (today.nextAction === "NONE" ? undefined : today.nextAction);
  return {
    action,
    state: clock.state,
    pending: clock.pending,
    locked: clock.locked,
    /** An earlier tap that nobody has confirmed; it is only ever retried. */
    unsettled: clock.command != null,
    saved: own?.businessDate === today.businessDate ? own : null,
    /** A tap of an earlier day that was only now confirmed. */
    recovered:
      own !== null && own.businessDate !== today.businessDate ? own : null,
    submit: async (proof?: ClockProof): Promise<ClockResult> => {
      if (action === undefined || clock.locked) return { kind: "IDLE" };
      setKept(null);
      return finish(await clock.submit(action, proof));
    },
    retry: async (): Promise<ClockResult> => finish(await clock.retry()),
  };
}

export type Clock = ReturnType<typeof useClock>;
