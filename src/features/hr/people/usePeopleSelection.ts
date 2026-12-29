"use client";

import { useState } from "react";

import { MAX_EMPLOYEE_ROWS } from "../../../../convex/model/hr/employeeCsv";
import type { EmployeeRow } from "./types";

/** People one change takes. */
export const MOST_SELECTED = MAX_EMPLOYEE_ROWS;

/** People ticked in the list; they stay ticked on its other pages. */
export function usePeopleSelection() {
  const [chosen, setChosen] = useState<ReadonlyMap<string, EmployeeRow> | null>(
    null,
  );
  // How many the last change was about, until somebody selects again.
  const [changed, setChanged] = useState<number | null>(null);
  const add = (people: readonly EmployeeRow[]) =>
    setChosen((now) => {
      const next = new Map(now);
      for (const person of people)
        if (next.has(person.id) || next.size < MOST_SELECTED)
          next.set(person.id, person);
      return next;
    });
  return {
    on: chosen !== null,
    chosen: chosen ?? new Map<string, EmployeeRow>(),
    changed,
    start: () => {
      setChanged(null);
      setChosen(new Map());
    },
    finish: (count: number) => {
      setChosen(null);
      setChanged(count);
    },
    stop: () => setChosen(null),
    add,
    toggle: (person: EmployeeRow) =>
      setChosen((now) => {
        const next = new Map(now);
        if (!next.delete(person.id) && next.size < MOST_SELECTED)
          next.set(person.id, person);
        return next;
      }),
  };
}
export type PeopleSelection = ReturnType<typeof usePeopleSelection>;
