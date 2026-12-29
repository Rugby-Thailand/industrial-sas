"use client";

import { useSyncExternalStore } from "react";

/**
 * An answer given on the approvals page that the server refused after the
 * reader had already gone to another page. The row that would say so is gone,
 * so the frame around the HR pages says it instead. It carries its own words:
 * the other page does not load those of the approvals.
 */
export interface UnsavedAnswer {
  /** Names the row, such as `OT · Somchai`. */
  readonly what: string;
  readonly title: string;
  readonly open: string;
  readonly close: string;
}
const NOTHING: readonly UnsavedAnswer[] = [];
let unsaved = NOTHING;
const listeners = new Set<() => void>();

function put(next: readonly UnsavedAnswer[]) {
  unsaved = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const answerNotSaved = (answer: UnsavedAnswer) =>
  put([...unsaved.filter(({ what }) => what !== answer.what), answer]);
export const forgetUnsaved = () => put(NOTHING);
export const useUnsavedAnswers = () =>
  useSyncExternalStore(
    subscribe,
    () => unsaved,
    () => NOTHING,
  );
