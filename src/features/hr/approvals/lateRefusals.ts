"use client";

import { useSyncExternalStore } from "react";

/**
 * An answer given on the approvals page that was refused, or never answered,
 * after the reader had already gone to another page. The row that would say so is gone,
 * so the frame around the HR pages says it instead. It carries its own words:
 * the other page does not load those of the approvals.
 */
export interface UnsavedAnswer {
  /** Who answered, in which company: nobody else may read it. */
  readonly by: string;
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
  put([
    ...unsaved.filter(
      ({ by, what }) => by === answer.by && what !== answer.what,
    ),
    answer,
  ]);
export const forgetUnsaved = () => put(NOTHING);
export function useUnsavedAnswers(by: string): readonly UnsavedAnswer[] {
  const all = useSyncExternalStore(
    subscribe,
    () => unsaved,
    () => NOTHING,
  );
  return all.filter((answer) => answer.by === by);
}
