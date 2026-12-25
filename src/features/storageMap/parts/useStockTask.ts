"use client";

import type { FunctionReference } from "convex/server";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useStockCommand, type StockDone } from "../data/useStockCommand";
import { useDesk } from "../desk/DeskContext";

const nothing = () => {};

/**
 * One change of the stock, started from a page. `send` finishes the page:
 * it says what was done, with Undo, and goes back to where the page was
 * opened from. `act` does the same and stays, for a button in a list.
 * Give a form `dirty` and `reset`, so nobody loses what they typed.
 */
export function useStockTask<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  {
    dirty = false,
    reset = nothing,
  }: { readonly dirty?: boolean; readonly reset?: () => void } = {},
) {
  const { tell, back } = useDesk();
  const command = useStockCommand(mutation);
  const draft = useNavigationDraft({ dirty, pending: false, discard: reset });
  type Content = Parameters<typeof command.run>[0];

  const send = (
    content: Content,
    said: string,
    /** In place of going back, such as opening what was made. */
    then: (done: StockDone) => void = () => back(),
  ) =>
    command.run(content, (done) => {
      // What was typed is saved now. Only then may the page close, or it
      // would ask whether to throw it away.
      draft.settle();
      command.complete(() => {
        tell({ text: said, historyId: done.historyId });
        then(done);
      });
    });
  const act = (
    content: Content,
    said: string,
    then: (done: StockDone) => void = nothing,
  ) =>
    command.run(content, (done) => {
      tell({ text: said, historyId: done.historyId });
      then(done);
    });
  return {
    busy: command.busy,
    failure: command.failure,
    clear: command.clear,
    /** What is wrong with one input, by the name the server uses. */
    errorOf: (field: string) =>
      command.failure?.field === field ? command.failure.message : undefined,
    send,
    act,
  };
}
export type StockTask = Pick<
  ReturnType<typeof useStockTask>,
  "busy" | "failure"
>;
