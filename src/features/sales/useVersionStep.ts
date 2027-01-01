"use client";

import { useState } from "react";

import { useWorkflowStep } from "@/hooks/useWorkflowStep";

/**
 * The older version somebody looks at, as one step over the page: Back comes
 * to the newest one again. Typed work of a draft with `scope` stays there.
 */
export function useVersionStep(scope: string) {
  const [versionNo, setVersionNo] = useState<number>();
  const step = useWorkflowStep("version", scope, versionNo !== undefined, () =>
    setVersionNo(undefined),
  );
  /** `undefined` is the newest. */
  const show = (next: number | undefined) => {
    if (next === undefined) {
      if (!step.back()) setVersionNo(undefined);
      return;
    }
    setVersionNo(next);
    step.enter();
  };
  return [versionNo, show] as const;
}
