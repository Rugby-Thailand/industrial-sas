import { useTranslations } from "next-intl";
import { useState } from "react";

import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";

import { useHrError } from "../HrShared";
import { classifyOutcome, useHrWrite } from "../useHrWrite";

/** One change of a holiday, with the words for why it was not saved. */
export function useHolidayWrite(intent: string) {
  const t = useTranslations("Hr.holidayYear");
  const write = useHrWrite(intent);
  const format = useRefusalFormatter();
  const error = useHrError();
  const [failure, setFailure] = useState<string | null>(null);
  /** Who may not is told what and where, with the request to ask about. */
  const reason = (outcome: unknown, actionLabel: string) => {
    const refusal = readAuthorizationRefusal(outcome);
    if (refusal)
      return format({ ...refusal, actionLabel, featureLabel: t("title") });
    const state = classifyOutcome(outcome);
    return state.kind === "REFUSED" ? error(state.code) : null;
  };
  return {
    ...write,
    failure,
    submit: (
      actionLabel: string,
      send: (requestId: string) => Promise<unknown>,
    ) => {
      setFailure(null);
      return write.submit(async (requestId) => {
        const outcome = await send(requestId);
        setFailure(reason(outcome, actionLabel));
        return outcome;
      });
    },
    reset: () => {
      setFailure(null);
      write.reset();
    },
  };
}
export type HolidayWrite = ReturnType<typeof useHolidayWrite>;
