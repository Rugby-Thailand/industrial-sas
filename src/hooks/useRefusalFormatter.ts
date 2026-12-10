"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";

import {
  formatAuthorizationRefusal,
  FormattedRefusal,
  readAuthorizationRefusal,
  type FormatAuthorizationRefusalInput,
} from "@/lib/authorization/refusalMessage";

/**
 * Returns a locale-aware authorization refusal formatter backed by the
 * `AuthorizationRefusal` message namespace (E3.4).
 */
export function useRefusalFormatter() {
  const tRefusal = useTranslations("AuthorizationRefusal");
  return useCallback(
    (input: FormatAuthorizationRefusalInput) =>
      formatAuthorizationRefusal(input, tRefusal),
    [tRefusal],
  );
}

/**
 * Returns `(actionLabel, outcome) => outcome`, which throws a
 * `FormattedRefusal` naming the action and `featureLabel` when the write was
 * refused, so a `useAsyncOperation` caller shows it as its error (E3.4).
 */
export function useRefusalCheck(featureLabel: string) {
  const format = useRefusalFormatter();
  return useCallback(
    <T>(actionLabel: string, outcome: T): T => {
      const refusal = readAuthorizationRefusal(outcome);
      if (refusal)
        throw new FormattedRefusal(
          format({ ...refusal, actionLabel, featureLabel }),
          refusal.reason,
        );
      return outcome;
    },
    [format, featureLabel],
  );
}
