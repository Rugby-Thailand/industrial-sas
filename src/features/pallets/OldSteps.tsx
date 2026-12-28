"use client";

import { useWorkflowStep } from "@/hooks/useWorkflowStep";

/** The steps of the questions on each page, by their names in the address. */
const STEPS = {
  load: { asked: "truck-loading" },
  store: {
    count: "store-count",
    label: "store-label",
    taken: "store-taken",
    pole: "store-pole",
  },
} as const;

function OldStep({
  name,
  scope,
}: {
  readonly name: string;
  readonly scope: string;
}) {
  useWorkflowStep(name, scope, false);
  return null;
}

/**
 * For a view that comes in place of one that may have asked something: the
 * step of that question leaves the address, else Back would do nothing once.
 */
export function OldSteps({ of }: { readonly of: keyof typeof STEPS }) {
  return Object.entries(STEPS[of]).map(([name, scope]) => (
    <OldStep key={name} name={name} scope={scope} />
  ));
}
