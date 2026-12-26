import { useState } from "react";

/**
 * The last answer, kept while the same question loads again: a short loss of
 * connection must not take away a form somebody is filling in. A refusal
 * replaces it at once, and another `scope` (person, reader) starts empty.
 */
export function useSteady<Outcome>(
  outcome: Outcome | undefined,
  scope: string,
): Outcome | undefined {
  const [kept, setKept] = useState({ scope, outcome });
  if (
    kept.scope !== scope ||
    (outcome !== undefined &&
      outcome !== kept.outcome &&
      // An equal answer in a new object must not re-render forever.
      JSON.stringify(outcome) !== JSON.stringify(kept.outcome))
  )
    setKept({ scope, outcome });
  return outcome ?? (kept.scope === scope ? kept.outcome : undefined);
}
