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
import type { WriteOutcomeError } from "@/lib/convex/mutationOutcome";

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

/**
 * Which ticket of the batch a refusal is about, such as `items.3.imageAssetId`;
 * -1 when it is about none of them.
 */
export function refusedItem({ kind, field }: WriteOutcomeError) {
  const index = field?.match(/^items\.(\d+)\.\w+$/)?.[1];
  return kind === "refusal" && index !== undefined ? Number(index) : -1;
}
