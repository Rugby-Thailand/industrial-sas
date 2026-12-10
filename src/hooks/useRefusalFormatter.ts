"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";

import {
  formatAuthorizationRefusal,
  FormattedRefusal,
  readAuthorizationRefusal,
  type AuthorizationRefusalMessageKey,
  type AuthorizationRefusalReason,
} from "@/lib/authorization/refusalMessage";

export interface FormatRefusalArgs {
  readonly reason: AuthorizationRefusalReason | (string & {});
  readonly requestId: string;
  readonly actionLabel?: string | undefined;
  readonly featureLabel?: string | undefined;
}

/**
 * Returns a locale-aware authorization refusal formatter backed by the
 * `AuthorizationRefusal` message namespace (E3.4).
 */
export function useRefusalFormatter() {
  const tRefusal = useTranslations("AuthorizationRefusal");
  return useCallback(
    (input: FormatRefusalArgs) =>
      formatAuthorizationRefusal({
        ...input,
        t: (key: AuthorizationRefusalMessageKey, values) =>
          (
            tRefusal as (
              k: AuthorizationRefusalMessageKey,
              v?: Record<string, string>,
            ) => string
          )(key, values),
      }),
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
