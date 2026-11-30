"use client";

import { useTranslations } from "next-intl";
import { useMemo, useReducer, useRef, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { thrownCommand } from "./purchaseDraft";

function subscribeToStorage(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/**
 * Stored request IDs (by request key) an operation sent without a
 * definitive answer, perhaps before a reload or in another tab. Read on the
 * client only, so the first render matches the server's; another tab's
 * answer updates them. `refresh` rereads them when a resend finds its entry
 * gone before that tab's storage event arrives. A failed read keeps the
 * last one: it proves nothing was answered.
 */
export function useUnansweredRequests(
  pending: (() => Readonly<Record<string, string>> | undefined) | undefined,
) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const last = useRef("{}");
  const snapshot = useSyncExternalStore(
    subscribeToStorage,
    () => {
      const current = pending ? pending() : {};
      if (current !== undefined) last.current = JSON.stringify(current);
      return last.current;
    },
    () => "{}",
  );
  const requests = useMemo(
    () => JSON.parse(snapshot) as Readonly<Record<string, string>>,
    [snapshot],
  );
  return [requests, refresh] as const;
}

/**
 * Run a write to its definitive answer, then retire every request it sent.
 * A Convex mutation that throws did not commit, so its error is an answer
 * too. Only a reload leaves a sent request unanswered: it stays stored, to
 * be resent exactly.
 */
export async function settle<T>(
  operation: { readonly retireRequests: () => void },
  work: () => Promise<T>,
) {
  try {
    return await work();
  } catch (error) {
    return thrownCommand(error);
  } finally {
    operation.retireRequests();
  }
}

/**
 * An earlier write whose answer never arrived, perhaps lost to a reload. Its
 * one action resends it exactly; nothing new of its kind is sent meanwhile.
 */
export function UnconfirmedNotice({
  pending,
  onResend,
  testId,
  className = "basis-full",
}: {
  readonly pending: boolean;
  readonly onResend: () => void;
  readonly testId: string;
  readonly className?: string;
}) {
  const t = useTranslations("Purchasing");
  return (
    <Notice
      tone="warning"
      className={className}
      title={t("unconfirmed.title")}
      body={t("unconfirmed.body")}
      testId={testId}
      action={
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onResend}
        >
          {pending ? t("recording") : t("unconfirmed.resend")}
        </Button>
      }
    />
  );
}

/**
 * The copy for a refused resend. The refusal proves only that this resend
 * was refused: the earlier change may still have been recorded.
 */
export function useResendRefusal() {
  const t = useTranslations("Purchasing");
  return (code: string) => ({
    title: t("unconfirmed.refused"),
    body: t("unconfirmed.refusedBody", { reason: t(`errors.${code}`) }),
  });
}
