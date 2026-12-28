"use client";

import type { FunctionReference } from "convex/server";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { useMutation } from "@/lib/convex/react";
import {
  answerOf,
  readStockAnswer,
  type StockDone,
  type StockRefusal,
} from "./stockAnswer";
import { useStockTexts } from "./useStockTexts";

export interface StockFailure {
  readonly code: string;
  /** The input to mark. */
  readonly field?: string | undefined;
  readonly message: string;
  /** What the message was filled in with, such as the job that is there. */
  readonly values?: StockRefusal["values"];
}

type StockMutation = FunctionReference<"mutation">;
type Content<Mutation extends StockMutation> = Omit<
  Mutation["_args"],
  "requestId"
>;

/** Nobody waits for the answer any more: the change is kept on this phone. */
export const KEPT = Symbol("kept");
/**
 * Writes a change down before it is sent, so that it outlives the signal. It
 * then waits for the answer, or gives `KEPT` when that takes too long. Nothing
 * comes back when it cannot be written down: it is sent as any other change.
 */
export type StockJournal<Content> = (
  content: Content,
  requestId: string,
) => ((answer: Promise<unknown>) => Promise<unknown>) | undefined;

/**
 * One change of the stock. Sending the same content again after no answer
 * uses the same request, so nothing is ever done twice. Leaving the page
 * waits for the answer.
 */
export function useStockCommand<Mutation extends StockMutation>(
  mutation: Mutation,
  journal?: StockJournal<Content<Mutation>>,
  /** False where its caller outlives the page that somebody leaves. */
  { holds = true }: { readonly holds?: boolean } = {},
) {
  const t = useTranslations("StockMap");
  const { errorText } = useStockTexts();
  const formatRefusal = useRefusalFormatter();
  const mutate = useMutation(mutation);
  const send = useUnansweredCommand<string>();
  const [failure, setFailure] = useState<StockFailure>();
  const operation = useAsyncOperation({
    describeError: () => "UNKNOWN",
    navigation: holds ? "write" : "read",
  });
  function run(
    content: Content<Mutation>,
    onDone: (done: StockDone) => void,
    /** For a caller that goes on with something else after a refusal. */
    onRefused?: (failure: StockFailure) => void,
    /** The signal is gone: it is on this phone and goes out by itself. */
    onKept?: () => void,
  ) {
    if (operation.busy) return;
    setFailure(undefined);
    let answered = false;
    const fail = (why: StockFailure) => {
      setFailure(why);
      onRefused?.(why);
    };
    void operation
      .run(
        () =>
          send(
            JSON.stringify(content),
            () => crypto.randomUUID(),
            async (requestId): Promise<unknown> => {
              // Written down before it is sent.
              const note = journal?.(content, requestId);
              const answer = answerOf(
                mutate({ ...content, requestId } as never),
              );
              return note ? note(answer) : answer;
            },
          ),
        (outcome) => {
          answered = true;
          if (outcome === KEPT) return onKept?.();
          const { done, denied, refused } = readStockAnswer(outcome);
          if (done) onDone(done);
          else if (denied)
            fail({
              code: denied.reason,
              message: formatRefusal({ ...denied, featureLabel: t("title") }),
            });
          else {
            const { code, field, values } = refused ?? { code: "UNKNOWN" };
            fail({ code, field, values, message: errorText(code, values) });
          }
        },
      )
      .then(() => {
        // Nobody knows whether it was done: the request had no answer.
        if (!answered)
          onRefused?.({ code: "UNKNOWN", message: errorText("UNKNOWN") });
      });
  }

  return {
    busy: operation.busy,
    failure:
      failure ??
      (operation.error
        ? { code: "UNKNOWN", message: errorText("UNKNOWN") }
        : undefined),
    run,
    /** Leaves the page once the finished write no longer holds it. */
    complete: operation.complete,
    clear: () => {
      setFailure(undefined);
      operation.setError("");
    },
  };
}
export type StockCommand<Mutation extends StockMutation> = ReturnType<
  typeof useStockCommand<Mutation>
>;
