"use client";

import { useEffect, useRef } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation } from "@/lib/convex/react";

import { useHrWrite } from "../useHrWrite";
import { bankFileOut, type PayRun } from "./payRun";

/** What every run command answers. */
type Outcome =
  | { readonly ok: false }
  | {
      readonly ok: true;
      readonly value: RefValue<typeof payrollRefs.calculateRun>;
    };
type Going = Extract<
  RefValue<typeof payrollRefs.calculateRun>,
  { written: true }
>;

const went = (outcome: Outcome): Going | null =>
  outcome.ok && outcome.value.written ? outcome.value : null;
const newId = () => crypto.randomUUID();

/** One person's payment, by the row of the run it pays. */
export interface PaymentResult {
  readonly rowId: string;
  readonly status: "PAID" | "FAILED";
  readonly reason?: string;
}
/** As many as the server takes in one command. */
const PAYMENTS_AT_ONCE = 100;

/** What becomes of days nobody was paid for. */
export interface Settled {
  readonly choice: "HERE" | "OWN_RUN" | "NOTHING" | "ASK";
  /** Absent means everybody nobody has decided about yet. */
  readonly employeeIds?: readonly string[];
  readonly reason?: string;
}

/**
 * Starts work on a pay run and follows it to its end. The server works in
 * small steps; this page asks for the next one while it is open. Work that
 * was left half done goes on from where it stopped, here or in another tab.
 */
export function useRunWork(
  payMonth: string,
  part: number,
  /** A run for chosen people, beside the company's own of the month. */
  ownRunId?: string,
) {
  const create = useMutation(payrollRefs.createRun);
  const update = useMutation(payrollRefs.updateRun);
  const calculate = useMutation(payrollRefs.calculateRun);
  const advance = useMutation(payrollRefs.advanceRun);
  const confirm = useMutation(payrollRefs.confirmRun);
  const sendBack = useMutation(payrollRefs.sendBackRun);
  const reopen = useMutation(payrollRefs.reopenRun);
  const record = useMutation(payrollRefs.recordPayments);
  const accounts = useMutation(payrollRefs.approveAccounts);
  const settle = useMutation(payrollRefs.settleDays);
  const cancel = useMutation(payrollRefs.cancelRun);
  const write = useHrWrite(`pay-run:${ownRunId ?? `${payMonth}:${part}`}`);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  usePendingGuard(write.pending);

  /** Ask for the next step until none is left. */
  const follow = async (outcome: Outcome): Promise<Outcome> => {
    let last = outcome;
    for (let going = went(last); going?.work && open.current;) {
      const next = await advance({
        requestId: newId(),
        runId: going.documentId,
        step: going.work.step,
      });
      // Another tab took this step; what it does shows here by itself.
      if (
        next.ok &&
        !next.value.written &&
        next.value.error.code === "PAYROLL_STEP_STALE"
      )
        return last;
      last = next;
      going = went(last);
    }
    return last;
  };
  const recalculate = async (outcome: Outcome): Promise<Outcome> => {
    const done = went(outcome);
    return done === null
      ? outcome
      : await follow(
          await calculate({ requestId: newId(), runId: done.documentId }),
        );
  };
  /** The first command is the one a lost answer is looked up by. */
  const submit = (
    first:
      | "create"
      | "calculate"
      | "update"
      | "advance"
      | "confirm"
      | "sendBack"
      | "reopen"
      | "cancel",
    send: (requestId: string) => Promise<Outcome>,
  ) => write.submit(send, undefined, `hr.payroll.run.${first}`);
  const seen = (run: PayRun) => ({
    runId: run._id,
    expectedVersion: run.version,
  });
  const begin = (requestId: string, payDate?: string) =>
    create({
      requestId,
      kind: "REGULAR",
      payMonth,
      payType: "ALL",
      part,
      ...(payDate === undefined ? {} : { payDate }),
    });

  return {
    pending: write.pending,
    locked: write.locked,
    state: write.state,
    retry: write.retry,
    /** Work out everybody's pay from what is known now. */
    calculate: (run: PayRun | undefined) =>
      submit(run === undefined ? "create" : "calculate", async (requestId) =>
        run === undefined
          ? await recalculate(await begin(requestId))
          : await follow(await calculate({ requestId, runId: run._id })),
      ),
    /** Set the day the run pays; amounts there are, are worked out again. */
    payOn: (run: PayRun | undefined, payDate: string) =>
      submit(run === undefined ? "create" : "update", async (requestId) => {
        if (run === undefined) return await begin(requestId, payDate);
        const set = await update({ requestId, ...seen(run), payDate });
        return run.status === "CALCULATED" ? await recalculate(set) : set;
      }),
    /** Change who the run leaves out, then calculate again. */
    leaveOut: (run: PayRun, excludedEmployeeIds: readonly string[]) =>
      submit(
        "update",
        async (requestId) =>
          await recalculate(
            await update({
              requestId,
              ...seen(run),
              excludedEmployeeIds: [...excludedEmployeeIds],
            }),
          ),
      ),
    /** Say what becomes of unpaid days; the run is calculated again after. */
    settle: (run: PayRun, { employeeIds, ...settled }: Settled) =>
      write.submit(
        (requestId) =>
          settle({
            requestId,
            ...seen(run),
            ...settled,
            ...(employeeIds === undefined
              ? {}
              : { employeeIds: [...employeeIds] }),
          }),
        undefined,
        "hr.payroll.unpaid.settle",
      ),
    /** Drop a run nobody approved. */
    drop: (run: PayRun) =>
      submit("cancel", (requestId) => cancel({ requestId, ...seen(run) })),
    /** Approve what is on the page: the server checks every row again. */
    approve: (run: PayRun) =>
      submit("confirm", async (requestId) =>
        follow(await confirm({ requestId, ...seen(run) })),
      ),
    /** Give the run back to whoever calculated it, approved or not yet. */
    giveBack: (run: PayRun, reason: string) =>
      run.status === "CONFIRMED"
        ? submit("reopen", async (requestId) =>
            follow(
              await reopen({
                requestId,
                ...seen(run),
                reason,
                // The page let nobody come this far without saying so.
                ...(bankFileOut(run) ? { bankDidNotPay: true } : {}),
              }),
            ),
          )
        : submit("sendBack", (requestId) =>
            sendBack({ requestId, ...seen(run), reason }),
          ),
    /** Approve accounts that changed after the approval, as they were seen. */
    approveAccounts: (
      run: PayRun,
      changed: readonly {
        readonly employeeId: string;
        readonly version: number;
      }[],
    ) =>
      write.submit(
        (requestId) =>
          accounts({ requestId, ...seen(run), accounts: [...changed] }),
        undefined,
        "hr.payroll.accounts.approve",
      ),
    /** Write down who was paid, or whose transfer failed and why. */
    recordPayments: (run: PayRun, results: readonly PaymentResult[]) =>
      write.submit(
        async (requestId) => {
          let last: Awaited<ReturnType<typeof record>> | undefined;
          for (let at = 0; at < results.length; at += PAYMENTS_AT_ONCE) {
            last = await record({
              requestId: at === 0 ? requestId : newId(),
              runId: run._id,
              results: results.slice(at, at + PAYMENTS_AT_ONCE),
            });
            if (!last.ok || !last.value.written) break;
          }
          return last;
        },
        undefined,
        "hr.payroll.payment.record",
      ),
    /** Go on with work that stopped half way. */
    goOn: (run: PayRun) =>
      submit(run.work === null ? "calculate" : "advance", async (requestId) =>
        run.work === null
          ? await calculate({ requestId, runId: run._id })
          : await follow(
              await advance({ requestId, runId: run._id, step: run.work.step }),
            ),
      ),
  };
}
export type RunWork = ReturnType<typeof useRunWork>;
