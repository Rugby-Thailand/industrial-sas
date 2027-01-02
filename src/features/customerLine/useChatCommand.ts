"use client";

import { useTranslations } from "next-intl";

import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { refusalIn } from "./lineApi";

type Answer<Value> =
  { readonly ok: true; readonly value: Value } | { readonly ok: false };

/**
 * One change of a chat or of the account at a time. `error` has the words for
 * a refusal; the change is not repeated by itself.
 */
export function useChatCommand(scope: string) {
  const t = useTranslations("CustomerLine.errors");
  const { run, ...operation } = useAsyncOperation({
    scope: `customer-line:${scope}`,
    describeError: (code) =>
      t.has(code as never) ? t(code as never) : t("UNKNOWN"),
    navigation: "write",
  });
  return {
    ...operation,
    clearError: () => operation.setError(""),
    run: <Value>(
      call: () => Promise<Answer<Value>>,
      onDone?: (value: Value) => void,
    ) =>
      run(async () => {
        const answer = await call();
        const refusal = refusalIn(answer);
        if (refusal !== null || !answer.ok)
          throw new Error(refusal?.code ?? "FORBIDDEN");
        return answer.value;
      }, onDone),
  };
}
