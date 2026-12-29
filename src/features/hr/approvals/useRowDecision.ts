"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { classifyOutcome, useHrWrite, type HrWriteState } from "../useHrWrite";
import { versionOf, type Answer, type InboxItem } from "./items";
import { intentOf, useAnswer, type Send } from "./useAnswer";

/** No command takes a decision back, so it waits this long before it is sent. */
export const HOLD_MS = 5_000;

/** Somebody else was first, or the row is no longer the reader's to decide. */
const TAKEN: ReadonlySet<string> = new Set([
  "REQUEST_NOT_PENDING",
  "VERSION_CONFLICT",
  "NOT_CURRENT_APPROVER",
  "LEAVE_STALE",
  "DECISION_STALE",
  "APPROVAL_NOT_PENDING",
  "APPROVAL_NOT_FOUND",
  "APPROVAL_EXPIRED",
  "NOT_FOUND",
]);
/** Leave the law gives may go back once one of these is the answer. */
const NO_LONGER_FITS: ReadonlySet<string> = new Set([
  "LEAVE_ATTENDANCE_CONFLICT",
  "LEAVE_PLAN_CHANGED",
  "LEAVE_EMPLOYMENT_CHANGED",
]);

interface Held {
  readonly kind: "HOLDING";
  readonly answer: Answer;
  readonly send: Send;
}
export type Phase =
  | { readonly kind: "OPEN" }
  | Held
  | { readonly kind: "SENDING"; readonly answer: Answer }
  | { readonly kind: "DONE"; readonly answer: Answer }
  | { readonly kind: "TAKEN" };
const OPEN: Phase = { kind: "OPEN" };
const UNKNOWN = { kind: "UNCERTAIN" } as const;

/**
 * One row's decision, from the tap to the answer. It waits five seconds in
 * which it can be undone, except an access change, which is sent at once.
 * Whoever leaves the page meanwhile sends it: leaving is not undoing.
 */
export function useRowDecision({
  item,
  live,
  onEnding,
  onUnsaved,
}: {
  readonly item: InboxItem;
  /** Whether the list still holds the row. */
  readonly live: boolean;
  /** The controls of the row are about to go. */
  readonly onEnding: () => void;
  /** The answer was not saved, and the row that would say so is gone. */
  readonly onUnsaved: () => void;
}) {
  const answerOf = useAnswer();
  const write = useHrWrite(intentOf(item), undefined, versionOf(item));
  const [phase, setPhase] = useState<Phase>(OPEN);
  const [noLongerFits, setNoLongerFits] = useState(false);
  if (!live && (phase.kind === "OPEN" || phase.kind === "HOLDING"))
    setPhase({ kind: "TAKEN" });

  const gone = useRef(false);
  // Whom to tell once the row is gone: the person and company that decided.
  const unsaved = useRef(onUnsaved);
  const tell = (state: HrWriteState<unknown>) => {
    if (
      state.kind !== "SAVED" &&
      !(state.kind === "REFUSED" && TAKEN.has(state.code))
    )
      unsaved.current();
  };
  // A write says nothing to a row that is gone, so the server's own answer is
  // kept beside it.
  const answered = useRef<HrWriteState<unknown>>(UNKNOWN);
  const listening =
    (send: Send): Send =>
    async (requestId) => {
      answered.current = UNKNOWN;
      const outcome = await send(requestId);
      answered.current = classifyOutcome(outcome);
      return outcome;
    };
  const settle = (answer: Answer, state: HrWriteState<unknown>) => {
    if (gone.current) return tell(answered.current);
    const taken = state.kind === "REFUSED" && TAKEN.has(state.code);
    if (state.kind === "SAVED" || taken) {
      onEnding();
      setPhase(taken ? { kind: "TAKEN" } : { kind: "DONE", answer });
      return;
    }
    if (state.kind === "REFUSED" && NO_LONGER_FITS.has(state.code))
      setNoLongerFits(true);
    // The row says why, and keeps what was filled in.
    setPhase(OPEN);
  };
  // What a repeated command answers; the command itself keeps its own copy.
  const sent = useRef<Answer>("YES");
  const submit = (answer: Answer, send: Send) => {
    sent.current = answer;
    setPhase({ kind: "SENDING", answer });
    void write.submit(listening(send)).then((state) => settle(answer, state));
  };

  const held = phase.kind === "HOLDING" ? phase : null;
  // The answer that still has to be sent; null once it is on its way.
  const waiting = useRef<Held | null>(null);
  const fire = useEffectEvent((next: Held) => {
    if (waiting.current !== next) return;
    waiting.current = null;
    onEnding();
    submit(next.answer, next.send);
  });
  useEffect(() => {
    waiting.current = held;
    if (held === null) return;
    const now = () => fire(held);
    const hidden = () => {
      if (document.visibilityState === "hidden") now();
    };
    const timer = window.setTimeout(now, HOLD_MS);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", now);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", now);
    };
  }, [held]);
  const sendLeft = useEffectEvent((left: Held) => {
    void left
      .send(crypto.randomUUID())
      .then(classifyOutcome, () => UNKNOWN)
      .then(tell);
  });
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const left = waiting.current;
      waiting.current = null;
      // The row is gone, so its own write state can no longer send it.
      if (left) sendLeft(left);
    };
  }, []);

  return {
    phase,
    write,
    noLongerFits,
    /** Nothing can be decided while a command is on its way or unknown. */
    locked: write.locked || phase.kind !== "OPEN",
    decide: (answer: Answer, reason = "") => {
      if (write.locked || phase.kind !== "OPEN") return;
      write.reset();
      unsaved.current = onUnsaved;
      const send = answerOf(item, answer, reason);
      if (item.source === "ACCESS") submit(answer, send);
      else setPhase({ kind: "HOLDING", answer, send });
    },
    undo: () => {
      if (phase.kind === "HOLDING") setPhase(OPEN);
    },
    retry: () => {
      const answer = sent.current;
      setPhase({ kind: "SENDING", answer });
      void write.retry().then((state) => settle(answer, state));
    },
    /** A row somebody else decided, but which waits here all the same. */
    reopen: () => setPhase(OPEN),
  };
}
export type RowDecision = ReturnType<typeof useRowDecision>;
