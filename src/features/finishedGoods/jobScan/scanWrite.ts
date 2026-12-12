"use client";

import { useMutation } from "convex/react";
import type {
  FunctionReference,
  FunctionReturnType,
  OptionalRestArgs,
} from "convex/server";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { useRefusalCheck } from "@/hooks/useRefusalFormatter";

type ScanAction =
  | "title"
  | "editRecord"
  | "changeLocation"
  | "delete"
  | "shipOut"
  | "returnToStock";

/**
 * A Scanned records write. Its authorization refusal throws a
 * `FormattedRefusal` naming the action on Scanned records, which the
 * operation running it shows with the request ID (E3.4).
 */
export function useScanWrite<Mutation extends FunctionReference<"mutation">>(
  ref: Mutation,
  action: ScanAction,
) {
  const t = useTranslations("JobScan");
  const mutate = useMutation(ref);
  const checkRefusal = useRefusalCheck(t("records"));
  const actionLabel = t(action);
  return useCallback(
    async (
      ...args: OptionalRestArgs<Mutation>
    ): Promise<FunctionReturnType<Mutation>> =>
      checkRefusal(actionLabel, await mutate(...args)),
    [actionLabel, checkRefusal, mutate],
  );
}
