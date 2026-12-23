"use client";

import { useAction, useMutation } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type {
  SetupProposal,
  SetupTarget,
} from "../../../convex/model/customers/setupAi";

export type SetupInput =
  | { readonly text: string }
  | {
      readonly document: {
        readonly documentId: Id<"customerDocuments">;
        readonly mimeType: string;
      };
    };

/**
 * Asks AI to read requirements, a site or a contact out of pasted text or an
 * uploaded document. It only proposes: the caller shows the answer for review
 * and saves it like a typed one. A newer question or `cancel` drops the last.
 */
export function useSetupProposal(customerId: Id<"customers">) {
  const t = useTranslations("CustomerProfile.assist");
  const propose = useAction(api.customers.setupAi.proposeCustomerSetup);
  const sign = useMutation(api.customers.documents.signCustomerDocuments);
  const attempt = useRef(0);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  async function sourceOf(input: SetupInput) {
    if ("text" in input) return { text: input.text };
    const { documentId, mimeType } = input.document;
    const signed = await sign({ customerId, documentIds: [documentId] });
    const url = signed.ok ? signed.value[0]?.url : undefined;
    return url ? { file: { url, contentType: mimeType } } : null;
  }

  async function ask(
    target: SetupTarget,
    input: SetupInput,
  ): Promise<SetupProposal | null> {
    const mine = (attempt.current += 1);
    setAsking(true);
    setError(undefined);
    let message = t("errors.AI_UNAVAILABLE");
    try {
      const source = await sourceOf(input);
      if (mine !== attempt.current) return null;
      if (source) {
        const outcome = await propose({ customerId, target, ...source });
        if (mine !== attempt.current) return null;
        const answer = outcome.ok ? outcome.value : undefined;
        if (answer?.ok) return answer.value;
        if (answer)
          message =
            "retryAfterMs" in answer
              ? t("errors.RATE_LIMITED", {
                  minutes: Math.max(1, Math.ceil(answer.retryAfterMs / 60_000)),
                })
              : t(`errors.${answer.error.code}`);
      }
    } catch {
      // The connection dropped, or access was withdrawn: say it can't be read.
    } finally {
      if (mine === attempt.current) setAsking(false);
    }
    if (mine === attempt.current) setError(message);
    return null;
  }

  return {
    ask,
    asking,
    error,
    cancel: () => {
      attempt.current += 1;
      setAsking(false);
      setError(undefined);
    },
  };
}
