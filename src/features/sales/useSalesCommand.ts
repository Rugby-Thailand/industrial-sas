"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import type { Id } from "../../../convex/_generated/dataModel";
import type { QuotationStatus } from "../../../convex/model/sales/quotations";

export interface Saved {
  readonly quotationId: Id<"salesQuotations">;
  readonly revision: number;
  readonly status: QuotationStatus;
}
export interface SalesFailure {
  readonly code: string;
  readonly field?: string | undefined;
  readonly message: string;
}
/** What every write of a quotation answers. */
export type SalesAnswer =
  | {
      readonly ok: true;
      readonly value:
        | (Saved & { readonly ok: true })
        | {
            readonly ok: false;
            readonly code: string;
            readonly field?: string | undefined;
            readonly changedBy?: string | undefined;
          };
    }
  | { readonly ok: false };

/** What a first step saved, or its refusal for the caller to pass on. */
export const savedOf = (answer: SalesAnswer): Saved | null =>
  answer.ok && answer.value.ok ? answer.value : null;
/** A refusal of our own, in the shape of the server's. */
export const refused = (code: string, field?: string): SalesAnswer => ({
  ok: true,
  value: { ok: false, code, field },
});

/**
 * One write at a time. The same content again keeps its request ID, so a save
 * without an answer never lands twice, and neither does the first half of a
 * step that needs two.
 */
export function useSalesCommand(scope: string) {
  const t = useTranslations("Sales.errors");
  const app = useTranslations("Sales");
  const why = useTranslations("Sales.lineWhy");
  const formatRefusal = useRefusalFormatter();
  const send = useUnansweredCommand<string>();
  const [failure, setFailure] = useState<SalesFailure>();
  /** Which button is waiting. */
  const [doing, setDoing] = useState<string>();
  const operation = useAsyncOperation({
    scope: `quotation:${scope}`,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const message = (code: string, changedBy?: string) =>
    code === "VERSION_CONFLICT" && changedBy
      ? t("CHANGED_BY", { name: changedBy })
      : t.has(code as never)
        ? t(code as never)
        : code.startsWith("LINE_")
          ? t("notByLine", {
              why: why(why.has(code as never) ? (code as "OTHER") : "OTHER"),
            })
          : t("UNKNOWN");

  async function run(
    name: string,
    content: unknown,
    dispatch: (requestId: string) => Promise<SalesAnswer>,
    onDone?: (saved: Saved) => void,
  ): Promise<boolean> {
    if (operation.busy) return false;
    setFailure(undefined);
    setDoing(name);
    let done = false;
    await operation.run(
      () =>
        send(
          JSON.stringify([name, content]),
          () => crypto.randomUUID(),
          (requestId) => dispatch(requestId),
        ),
      (outcome) => {
        const refusal = readAuthorizationRefusal(outcome);
        if (refusal) {
          setFailure({
            code: "DENIED",
            message: formatRefusal({
              ...refusal,
              actionLabel: app("save"),
              featureLabel: app("title"),
            }),
          });
          return;
        }
        const value = outcome.ok ? outcome.value : undefined;
        if (value?.ok) {
          done = true;
          onDone?.(value);
          return;
        }
        const code = value?.code ?? "UNKNOWN";
        setFailure({
          code,
          field: value?.field,
          message: message(code, value?.changedBy),
        });
      },
    );
    return done;
  }

  return {
    run,
    busy: operation.busy,
    /** Whether this button's write is on its way. */
    doing: (name: string) => operation.busy && doing === name,
    failure:
      failure ??
      (operation.error
        ? ({ code: "UNKNOWN", message: t("UNANSWERED") } satisfies SalesFailure)
        : undefined),
    fail: (code: string, field?: string) =>
      setFailure({ code, field, message: message(code) }),
    clear: () => {
      setFailure(undefined);
      operation.setError("");
    },
    /** Leaves the page once nothing of the write holds it. */
    complete: operation.complete,
  };
}
export type SalesCommand = ReturnType<typeof useSalesCommand>;
