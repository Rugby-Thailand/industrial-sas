"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";

/** What every write to a record under a customer answers with. */
interface ChildAnswer {
  readonly ok: boolean;
  readonly documentId?: string;
  readonly code?: string;
  readonly field?: string;
}
interface Failure {
  readonly code: string;
  readonly field?: string | undefined;
  readonly message: string;
}

/**
 * One write to a record under a customer (requirements, a site, a note…).
 * A retry of the same content reuses its request ID, so an unanswered save
 * never lands twice. `failure.field` names the input to mark.
 */
export function useCustomerCommand(scope: string) {
  const t = useTranslations("CustomerProfile");
  const formatRefusal = useRefusalFormatter();
  const send = useUnansweredCommand<string>();
  const [failure, setFailure] = useState<Failure>();
  const operation = useAsyncOperation({
    scope: `customer-record:${scope}`,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const message = (code: string) =>
    t.has(`errors.${code}` as never)
      ? t(`errors.${code}` as never)
      : t("errors.UNKNOWN");

  function run(
    content: unknown,
    dispatch: (requestId: string) => Promise<unknown>,
    onDone: (documentId: string) => void,
  ) {
    if (operation.busy) return;
    setFailure(undefined);
    void operation.run(
      () =>
        send(
          JSON.stringify(content),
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
              actionLabel: t("save"),
              featureLabel: t("customers"),
            }),
          });
          return;
        }
        const answer = (outcome as { value?: ChildAnswer } | undefined)?.value;
        if (answer?.ok) onDone(answer.documentId ?? "");
        else {
          const code = answer?.code ?? "UNKNOWN";
          setFailure({ code, field: answer?.field, message: message(code) });
        }
      },
    );
  }

  return {
    busy: operation.busy,
    failure:
      failure ??
      (operation.error
        ? { code: "UNKNOWN", field: undefined, message: message("UNKNOWN") }
        : undefined),
    run,
    /** Closes the foreground the write came from, once its guard is released. */
    complete: operation.complete,
    fail: (code: string, field?: string) =>
      setFailure({ code, field, message: message(code) }),
    clear: () => {
      setFailure(undefined);
      operation.setError("");
    },
  };
}
export type CustomerCommand = ReturnType<typeof useCustomerCommand>;
