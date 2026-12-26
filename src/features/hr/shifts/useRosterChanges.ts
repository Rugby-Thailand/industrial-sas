"use client";

import { useRef, useState } from "react";

import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrWrite, type HrWriteState } from "../useHrWrite";
import type { RosterPerson, ShiftRow } from "./types";
import {
  cellKey,
  commandsFor,
  monthOf,
  undoCommands,
  type Changed,
  type Command,
  type LeftDay,
  type Picked,
  type Target,
} from "./weekModel";

/** What the last change or Undo came to. */
export type Outcome =
  | { readonly kind: "SAVED"; readonly changed: readonly Changed[] }
  | {
      /** The first month went through, a later one did not. */
      readonly kind: "PART";
      readonly changed: readonly Changed[];
      readonly savedMonth: string;
      readonly refusedMonth: string;
      readonly code: string;
    }
  | { readonly kind: "REFUSED"; readonly code: string }
  | { readonly kind: "UNDONE"; readonly left: readonly LeftDay[] };

type Saved = {
  readonly cells?: readonly {
    readonly employeeId: string;
    readonly date: string;
    readonly revision: number;
  }[];
};

/** Commands that are being sent one after the other. */
interface Run {
  readonly mode: "SAVE" | "UNDO";
  commands: readonly Command[];
  readonly before: ReadonlyMap<string, Picked>;
  readonly changed: Changed[];
  readonly left: LeftDay[];
  index: number;
}

/**
 * Save a change to the week and take it back. A week can touch two months
 * and an Undo several old shifts, while the server takes one month and one
 * shift at a time, so each is a run of commands. A command whose answer was
 * lost stops the run until `retry` learns what became of it.
 */
export function useRosterChanges({
  siteId,
  people,
  shifts,
}: {
  readonly siteId: string;
  readonly people: readonly RosterPerson[];
  readonly shifts: readonly ShiftRow[];
}) {
  const assign = useMutation(hrRefs.assignRoster);
  const write = useHrWrite<Saved>(`roster:${siteId}`);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const run = useRef<Run | null>(null);

  const send = (command: Command) =>
    write.submit((requestId) =>
      assign({
        requestId,
        warehouseId: siteId,
        action: command.action as never,
        cells: [...command.cells],
      }),
    );

  /** Take one answer; true when the run may go on. */
  const take = (current: Run, state: HrWriteState<Saved>): boolean => {
    const command = current.commands[current.index]!;
    if (state.kind === "SAVED") {
      const revisions = new Map(
        (state.value.cells ?? []).map((cell) => [
          cellKey(cell.employeeId, cell.date),
          cell.revision,
        ]),
      );
      for (const cell of command.cells) {
        const key = cellKey(cell.employeeId, cell.date);
        const before = current.before.get(key);
        if (before !== undefined)
          current.changed.push({
            ...before,
            after: revisions.get(key) ?? cell.expectedRevision + 1,
          });
      }
      current.index += 1;
      return true;
    }
    if (state.kind === "REFUSED" && current.mode === "UNDO") {
      const why =
        state.code === "ROSTER_STALE"
          ? "CHANGED"
          : state.code === "SHIFT_STALE" || state.code === "SHIFT_INACTIVE"
            ? "SHIFT_EDITED"
            : "LOCKED";
      // The server names the one day it refused; the others still go back.
      const isNamed = (cell: Command["cells"][number]) =>
        cellKey(cell.employeeId, cell.date) === state.reason;
      const named = command.cells.filter(isNamed);
      const refused = named.length > 0 ? named : command.cells;
      for (const { employeeId, date } of refused)
        current.left.push({ employeeId, date, why });
      const rest = command.cells.filter((cell) => !refused.includes(cell));
      if (rest.length === 0) current.index += 1;
      else
        current.commands = current.commands.map((sent) =>
          sent === command ? { ...command, cells: rest } : sent,
        );
      return true;
    }
    return false;
  };

  const finish = (current: Run): Outcome => {
    run.current = null;
    write.reset();
    const result: Outcome =
      current.mode === "UNDO"
        ? { kind: "UNDONE", left: current.left }
        : { kind: "SAVED", changed: current.changed };
    setOutcome(result);
    return result;
  };

  /** Send what is left of a run. Null when it stopped without an answer. */
  const proceed = async (
    current: Run,
    first?: Promise<HrWriteState<Saved>>,
  ): Promise<Outcome | null> => {
    run.current = current;
    let answer = first;
    while (current.index < current.commands.length) {
      const command = current.commands[current.index]!;
      const state = await (answer ?? send(command));
      answer = undefined;
      if (take(current, state)) continue;
      // Unknown, denied or left behind: the write's own state says so, and
      // only an unknown answer can be asked for again.
      if (state.kind !== "REFUSED") {
        if (state.kind !== "UNCERTAIN") run.current = null;
        return null;
      }
      run.current = null;
      write.reset();
      const refused: Outcome =
        current.changed.length === 0
          ? { kind: "REFUSED", code: state.code }
          : {
              kind: "PART",
              changed: current.changed,
              savedMonth: monthOf(current.changed[0]!.date),
              refusedMonth: monthOf(command.cells[0]!.date),
              code: state.code,
            };
      setOutcome(refused);
      return refused;
    }
    return finish(current);
  };

  return {
    outcome,
    state: write.state,
    pending: write.pending,
    /** A command is waiting for its answer, so no other can be sent. */
    locked: write.locked,
    dismiss: () => {
      write.reset();
      setOutcome(null);
    },
    save: (action: Target, days: readonly Picked[]) => {
      setOutcome(null);
      return proceed({
        mode: "SAVE",
        commands: commandsFor(action, days),
        before: new Map(
          days.map((day) => [cellKey(day.employeeId, day.date), day]),
        ),
        changed: [],
        left: [],
        index: 0,
      });
    },
    undo: (changed: readonly Changed[]) => {
      const { commands, left } = undoCommands(changed, people, shifts);
      setOutcome(null);
      return proceed({
        mode: "UNDO",
        commands,
        before: new Map(),
        changed: [],
        left: [...left],
        index: 0,
      });
    },
    /** Ask again with the same identity, then go on with the run. */
    retry: async (): Promise<Outcome | null> => {
      const current = run.current;
      if (current !== null) return await proceed(current, write.retry());
      await write.retry();
      return null;
    },
  };
}
