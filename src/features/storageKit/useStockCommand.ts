"use client";

import type { FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { useMutation } from "@/lib/convex/react";
import { useStockTexts } from "./useStockTexts";

type Values = Readonly<Record<string, string | number>>;
interface Refusal {
  readonly code: string;
  readonly field?: string | undefined;
  readonly values?: Values | undefined;
}
/** The answer of every stock command, see `stockCommand` on the server. */
type Answer =
  | ({ readonly written: true } & StockDone)
  | { readonly written: false; readonly error: Refusal };

export interface StockFailure {
  readonly code: string;
  /** The input to mark. */
  readonly field?: string | undefined;
  readonly message: string;
  /** What the message was filled in with, such as the job that is there. */
  readonly values?: Values | undefined;
}
export interface StockDone {
  readonly documentId: string;
  /** For Undo. Missing when nothing of the stock changed. */
  readonly historyId?: string | undefined;
  /** The revision after this change. Only jobs on pallets have it. */
  readonly rev?: number | undefined;
  /** Of the settings after this change. Only saving them has it. */
  readonly version?: number | undefined;
  /** What left, for its delivery note. Only a shipment that was sent has it. */
  readonly dispatchId?: string | undefined;
  /** New pallets that wait for a place, after goods came in. */
  readonly palletIds?: readonly string[] | undefined;
  /** More than one change can do was asked for: this many are still to do. */
  readonly left?: number | undefined;
  /** Fetched straight onto the truck, as 1: the waiting area took no more. */
  readonly straight?: number | undefined;
  /** So many more fit on this truck. */
  readonly room?: number | undefined;
  /** A count left these pallets alone, as they changed since. */
  readonly skipped?: number | undefined;
  /** Pallets that a count found, and that now need a place. */
  readonly waiting?: number | undefined;
}

type StockMutation = FunctionReference<"mutation">;
type Content<Mutation extends StockMutation> = Omit<
  Mutation["_args"],
  "requestId"
>;

/** What the server said when it rolled everything back. */
function thrownRefusal(error: unknown): Refusal | null {
  const data: unknown = error instanceof ConvexError ? error.data : null;
  return data && typeof data === "object" && "code" in data
    ? (data as Refusal)
    : null;
}

/**
 * One change of the stock. Sending the same content again after no answer
 * uses the same request, so nothing is ever done twice. Leaving the page
 * waits for the answer.
 */
export function useStockCommand<Mutation extends StockMutation>(
  mutation: Mutation,
) {
  const t = useTranslations("StockMap");
  const { errorText } = useStockTexts();
  const formatRefusal = useRefusalFormatter();
  const mutate = useMutation(mutation);
  const send = useUnansweredCommand<string>();
  const [failure, setFailure] = useState<StockFailure>();
  const operation = useAsyncOperation({
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  function run(
    content: Content<Mutation>,
    onDone: (done: StockDone) => void,
    /** For a caller that goes on with something else after a refusal. */
    onRefused?: (failure: StockFailure) => void,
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
              try {
                return await mutate({ ...content, requestId } as never);
              } catch (error) {
                // An answer, not a lost connection: a retry is a new request.
                const refusal = thrownRefusal(error);
                if (!refusal) throw error;
                return { ok: true, value: { written: false, error: refusal } };
              }
            },
          ),
        (outcome) => {
          answered = true;
          const denied = readAuthorizationRefusal(outcome);
          if (denied) {
            fail({
              code: denied.reason,
              message: formatRefusal({ ...denied, featureLabel: t("title") }),
            });
            return;
          }
          const answer = (outcome as { readonly value?: Answer }).value;
          if (answer?.written) onDone(answer);
          else {
            const { code, field, values }: Refusal = answer?.error ?? {
              code: "UNKNOWN",
            };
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
