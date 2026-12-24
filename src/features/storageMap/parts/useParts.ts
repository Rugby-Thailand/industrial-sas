"use client";

import type { FunctionReference } from "convex/server";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { StockDone } from "../data/useStockCommand";
import { useDesk } from "../desk/DeskContext";
import { useStockTask } from "./useStockTask";

export interface Part<Content> {
  readonly content: Content;
  /** The pallets it is about. */
  readonly ids: readonly string[];
}

interface Progress {
  readonly done: number;
  readonly total: number;
}

/**
 * A change of any number of pallets. One command takes a part of them, so the
 * parts go one after the other. Pallets that are done are no longer picked:
 * when one part is refused, the page is left with the others.
 */
export function useParts<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  form?: Parameters<typeof useStockTask<Mutation>>[1],
) {
  const t = useTranslations("StockPlacing.parts");
  const task = useStockTask(mutation, form);
  const { picked, setPicked, tell, back } = useDesk();
  const [progress, setProgress] = useState<
    (Progress & { readonly several: boolean }) | null
  >(null);
  const busy = task.busy || (progress !== null && !task.failure);
  type Content = Parameters<typeof task.send>[0];

  function run(
    parts: readonly Part<Content>[],
    said: string,
    {
      stay = false,
      keep = false,
      then,
    }: {
      /** There is more to do on this page. */
      readonly stay?: boolean;
      /** The pallets stay picked, for the page that comes next. */
      readonly keep?: boolean;
      /** In place of going back. */
      readonly then?: (done: StockDone) => void;
    } = {},
  ) {
    if (busy) return;
    const several = parts.length > 1;
    const total = parts.reduce((sum, part) => sum + part.ids.length, 0);
    const finished = new Set<string>();
    const next = (i: number) => {
      const part = parts[i];
      if (!part) return;
      setProgress({ done: finished.size, total, several });
      const isDone = () => {
        for (const id of part.ids) finished.add(id);
        if (!keep)
          setPicked(new Set([...picked].filter((id) => !finished.has(id))));
      };
      if (i < parts.length - 1)
        task.act(
          part.content,
          t("done", { done: finished.size + part.ids.length, total }),
          () => {
            isDone();
            next(i + 1);
          },
        );
      else
        (stay ? task.act : task.send)(part.content, said, (done) => {
          isDone();
          // Undo would only take back the last part.
          if (several) tell({ text: said });
          if (stay) setProgress(null);
          if (then) then(done);
          else if (!stay) back();
        });
    };
    next(0);
  }

  return {
    ...task,
    run,
    clear() {
      task.clear();
      setProgress(null);
    },
    /**
     * Until the change is over, also while the page looks up where to go
     * next: what is on it stays as it was sent, and cannot be sent again.
     */
    busy,
    /** How far a change in several parts is. */
    progress: progress?.several ? progress : null,
  };
}
export type PartsTask = Pick<
  ReturnType<typeof useParts>,
  "busy" | "failure" | "progress"
>;

/**
 * The stock and the ticked pallets, as they were while a change is under way:
 * pallets that already stand on their new spot would empty the page before it
 * closes.
 */
export function useHeldDesk(held: boolean) {
  const { board, picked } = useDesk();
  const [kept, setKept] = useState({ board, picked });
  if (!held && (kept.board !== board || kept.picked !== picked))
    setKept({ board, picked });
  return held ? kept : { board, picked };
}
