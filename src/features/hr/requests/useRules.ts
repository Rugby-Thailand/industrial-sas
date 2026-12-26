"use client";

import type { FunctionArgs } from "convex/server";
import { useTranslations } from "next-intl";

import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrError } from "../HrShared";
import type { MyRequest } from "./look";
import type { Settings } from "./RequestForm";
import { useSettled } from "./useSettled";

type Setting = Settings[number];
type Asked = FunctionArgs<typeof hrRefs.requestAllowed>;

/** Rules only the server can hold against a request; most kinds have none. */
const hasRules = (setting: Setting | undefined): boolean =>
  setting !== undefined &&
  (setting.minAdvanceDays !== undefined ||
    setting.maxBackdateDays !== undefined ||
    setting.minMinutes !== undefined ||
    setting.maxPerDay !== undefined ||
    setting.maxPerWeek !== undefined ||
    setting.maxPerMonth !== undefined ||
    setting.gender !== undefined);

/**
 * The company's rule that this request breaks, known before it is sent. It is
 * asked only where a rule was set, and never holds up sending.
 */
export function useBrokenRule({
  kind,
  setting,
  date,
  minutes,
  amountSatang,
  returned,
}: {
  /** Null for what has no rules of this sort, or answers them elsewhere. */
  readonly kind: Asked["kind"] | null;
  readonly setting: Setting | undefined;
  /** The first day it is about; empty while none is chosen. */
  readonly date: string;
  readonly minutes?: number | undefined;
  /** The amount of an advance, where one is limited. */
  readonly amountSatang?: number | undefined;
  readonly returned: MyRequest | undefined;
}): string | null {
  const args = {
    date,
    ...(minutes === undefined ? {} : { minutes }),
    ...(amountSatang === undefined ? {} : { amountSatang }),
    ...(returned?.source === "REQUEST"
      ? { currentRequestId: returned.id as string }
      : {}),
  };
  const key = JSON.stringify([kind, args]);
  const settled = useSettled({ kind, args }, key);
  const outcome = useHrQuery(
    hrRefs.requestAllowed,
    settled.kind === null ||
      settled.args.date === "" ||
      !(hasRules(setting) || settled.args.amountSatang !== undefined)
      ? "skip"
      : { kind: settled.kind, ...settled.args },
  );
  // An answer about what was chosen before says nothing about this.
  return JSON.stringify([settled.kind, settled.args]) === key &&
    outcome?.ok &&
    outcome.value.ok
    ? outcome.value.reason
    : null;
}

/** Why it is refused, with the number of days where the rule has one. */
export function useRefusalWords(setting: Setting | undefined) {
  const t = useTranslations("Hr.requestForm");
  const reasonOf = useHrError();
  return (code: string): string => {
    const ahead = setting?.minAdvanceDays;
    const back = setting?.maxBackdateDays;
    return code === "REQUEST_NOTICE_REQUIRED" && ahead !== undefined
      ? t("notice", { count: ahead })
      : code === "REQUEST_TOO_LATE" && back !== undefined
        ? t("tooLate", { count: back })
        : reasonOf(code);
  };
}
