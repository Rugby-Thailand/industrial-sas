"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  QUOTATION_LIMITS,
  type QuotationStatus,
} from "../../../convex/model/sales/quotations";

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
export interface SalesRefusal {
  readonly code: string;
  readonly field?: string | undefined;
  readonly reason?: string | undefined;
  readonly changedBy?: string | undefined;
  /** The name of an item that a change took out, so it is not in the list. */
  readonly item?: string | undefined;
  /** Pieces that are packed or sent, when they are in the way. */
  readonly packed?: number | undefined;
  /** In pieces: how many were asked for, and how many there are. */
  readonly numbers?:
    { readonly wanted: number; readonly left: number } | undefined;
}
/** What every write answers: of a quotation, or of what `Done` says. */
export type SalesAnswer<Done = Saved> =
  | {
      readonly ok: true;
      readonly value:
        | (Done & { readonly ok: true })
        | (SalesRefusal & { readonly ok: false });
    }
  | { readonly ok: false };

/** What a first step saved, or its refusal for the caller to pass on. */
export const savedOf = (answer: SalesAnswer): Saved | null =>
  answer.ok && answer.value.ok ? answer.value : null;
/** A refusal of our own, in the shape of the server's. */
export const refused = (code: string, field?: string): SalesAnswer<never> => ({
  ok: true,
  value: { ok: false, code, field },
});

/**
 * One write at a time. The same content again keeps its request ID, so a save
 * without an answer never lands twice, and neither does the first half of a
 * step that needs two.
 */
export function useSalesCommand<Done = Saved>(
  scope: string,
  {
    /** Words for a refusal that need more than its code; `null` has none. */
    describe,
    feature,
  }: {
    readonly describe?: (refusal: SalesRefusal) => string | null;
    /** What the page is called, for somebody without the right. */
    readonly feature?: string;
  } = {},
) {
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
  const message = (refusal: SalesRefusal) =>
    describe?.(refusal) ?? usual(refusal);
  const usual = ({ code, changedBy }: SalesRefusal) =>
    code === "VERSION_CONFLICT" && changedBy
      ? t("CHANGED_BY", { name: changedBy })
      : t.has(code as never)
        ? // The refusals that say a limit take it from here.
          t(code as never, QUOTATION_LIMITS as never)
        : code.startsWith("LINE_")
          ? t("notByLine", {
              why: why(why.has(code as never) ? (code as "OTHER") : "OTHER"),
            })
          : t("UNKNOWN");

  async function run(
    name: string,
    content: unknown,
    dispatch: (requestId: string) => Promise<SalesAnswer<Done>>,
    onDone?: (saved: Done) => void,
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
        const denied = readAuthorizationRefusal(outcome);
        if (denied) {
          setFailure({
            code: "DENIED",
            message: formatRefusal({
              ...denied,
              actionLabel: app("save"),
              featureLabel: feature ?? app("title"),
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
        const refusal: SalesRefusal = value ?? { code: "UNKNOWN" };
        setFailure({
          code: refusal.code,
          field: refusal.field,
          message: message(refusal),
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
      setFailure({ code, field, message: message({ code, field }) }),
    clear: () => {
      setFailure(undefined);
      operation.setError("");
    },
    /** Leaves the page once nothing of the write holds it. */
    complete: operation.complete,
  };
}
export type SalesCommand = ReturnType<typeof useSalesCommand>;

/**
 * A complaint about something that was missing goes once it is there.
 * `missing` says whether it still is; `undefined` is another kind of refusal.
 */
export function useFixedFailure(
  { failure, clear }: Pick<SalesCommand, "failure" | "clear">,
  missing: (failure: SalesFailure) => boolean | undefined,
) {
  /** The one that was seen while its thing was missing. */
  const [seen, setSeen] = useState<SalesFailure>();
  if (!failure) return;
  const still = missing(failure);
  if (still === true && seen !== failure) setSeen(failure);
  if (still === false && seen === failure) {
    setSeen(undefined);
    clear();
  }
}
