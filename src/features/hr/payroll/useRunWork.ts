"use client";

import { useEffect, useRef } from "react";

import { usePendingGuard } from "@/components/providers/draftGuard";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useMutation } from "@/lib/convex/react";

import { useHrWrite } from "../useHrWrite";
import type { PayRun } from "./payRun";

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

/**
 * Starts work on a pay run and follows it to its end. The server works in
 * small steps; this page asks for the next one while it is open. Work that
 * was left half done goes on from where it stopped, here or in another tab.
 */
export function useRunWork(payMonth: string, part: number) {
  const create = useMutation(payrollRefs.createRun);
  const update = useMutation(payrollRefs.updateRun);
  const calculate = useMutation(payrollRefs.calculateRun);
  const advance = useMutation(payrollRefs.advanceRun);
  const cancel = useMutation(payrollRefs.cancelRun);
  const write = useHrWrite<Going>(`pay-run:${payMonth}:${part}`);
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
    first: "create" | "calculate" | "cancel" | "update" | "advance",
    send: (requestId: string) => Promise<Outcome>,
  ) => write.submit(send, undefined, `hr.payroll.run.${first}`);
  const begin = (requestId: string) =>
    create({ requestId, kind: "REGULAR", payMonth, payType: "ALL", part });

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
    /** Another run in its place, for dates the company changed since. */
    startOver: (run: PayRun) =>
      submit("cancel", async (requestId) => {
        const gone = await cancel({
          requestId,
          runId: run._id,
          expectedVersion: run.version,
        });
        return went(gone) === null
          ? gone
          : await recalculate(await begin(newId()));
      }),
    /** Change who the run leaves out, then calculate again. */
    leaveOut: (run: PayRun, excludedEmployeeIds: readonly string[]) =>
      submit(
        "update",
        async (requestId) =>
          await recalculate(
            await update({
              requestId,
              runId: run._id,
              expectedVersion: run.version,
              payDate: run.payDate,
              excludedEmployeeIds: [...excludedEmployeeIds],
            }),
          ),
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
