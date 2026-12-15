"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useRouter } from "@/i18n/navigation";
import { completeTask } from "@/lib/taskNavigation";
import {
  customerLineGroupPath,
  customerLineRefs,
  normalizeLineErrorCode,
  readLineWriteOutcome,
} from "./lineApi";

export type GroupStateTransition = (
  expectedVersion: number,
  state: "active" | "paused" | "pending",
  reviewAgain?: boolean,
  onSettledInPlace?: () => void,
) => Promise<void>;

/**
 * Pause, resume and re-review. A transition that starts a fresh enrollment
 * replaces the route with it; the query can lose the old enrollment while the
 * mutation settles or while that redirect runs, so `redirecting` stays true.
 */
export function useGroupStateTransition(
  groupId: string,
  suggestedCustomerId: string | undefined,
) {
  const t = useTranslations("CustomerLine");
  const router = useRouter();
  const setGroupState = useMutation(customerLineRefs.setGroupState);
  const operation = useAsyncOperation({
    scope: `customer-line-group-state:${groupId}`,
    describeError: (code) => t(`errors.${normalizeLineErrorCode(code)}`),
    navigation: "write",
  });
  const [error, setError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);

  const run: GroupStateTransition = async (
    expectedVersion,
    state,
    reviewAgain = false,
    onSettledInPlace,
  ) => {
    if (operation.busy || redirecting) return;
    setError(null);
    await operation.run(
      () => setGroupState({ groupId, expectedVersion, state }),
      (outcome) => {
        const result = readLineWriteOutcome(outcome);
        if (!result.ok) {
          setError(t(`errors.${result.code}`));
          return;
        }
        if (
          outcome.ok &&
          typeof outcome.value === "object" &&
          outcome.value !== null &&
          "groupId" in outcome.value
        ) {
          const destination = customerLineGroupPath(
            outcome.value.groupId,
            reviewAgain ? suggestedCustomerId : undefined,
          );
          setRedirecting(true);
          operation.complete(() => completeTask(destination, router.replace));
        } else if (onSettledInPlace) {
          operation.complete(onSettledInPlace);
        }
      },
    );
  };

  return {
    run,
    busy: operation.busy,
    redirecting,
    error: error ?? (operation.error || null),
    clearError: () => setError(null),
  };
}
