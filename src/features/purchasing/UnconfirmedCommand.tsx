"use client";

import { useTranslations } from "next-intl";
import { useMemo, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";

function subscribeToStorage(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/**
 * Durable request keys an operation sent without a definitive answer,
 * including ones stored before a reload. Read on the client only, so the
 * first render matches the server's; another tab's answer updates them.
 */
export function useUnansweredRequests(
  pending: (() => readonly string[]) | undefined,
): readonly string[] {
  const snapshot = useSyncExternalStore(
    subscribeToStorage,
    () => JSON.stringify(pending?.() ?? []),
    () => "[]",
  );
  return useMemo(() => JSON.parse(snapshot) as string[], [snapshot]);
}

/**
 * An earlier write whose answer never arrived, perhaps lost to a reload. Its
 * one action resends it exactly; nothing new of its kind is sent meanwhile.
 */
export function UnconfirmedNotice({
  pending,
  failed,
  onResend,
  testId,
  className = "basis-full",
}: {
  readonly pending: boolean;
  /** The last resend got no answer either. */
  readonly failed: boolean;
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
    >
      {failed ? <ErrorNotice message={t("errors.UNKNOWN")} /> : null}
    </Notice>
  );
}
