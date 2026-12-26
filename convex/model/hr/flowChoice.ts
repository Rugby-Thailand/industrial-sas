/**
 * The approval steps settings offers as one tap. Anything else a company
 * saved is CUSTOM: shown as such and never rewritten to one of these.
 */
export const FLOW_CHOICES = {
  LEAD: ["SUPERVISOR"],
  HR: ["HR"],
  LEAD_HR: ["SUPERVISOR", "HR"],
} as const;
export type FlowChoice = keyof typeof FLOW_CHOICES;
export type ShownChoice = FlowChoice | "CUSTOM";

/** Which choice these steps are. No saved flow means the team lead decides. */
export function flowChoice(
  nodes: readonly { readonly type: string }[] | null,
): ShownChoice {
  if (nodes === null) return "LEAD";
  const types = nodes.map((node) => node.type).join(" ");
  for (const choice of Object.keys(FLOW_CHOICES) as FlowChoice[])
    if (FLOW_CHOICES[choice].join(" ") === types) return choice;
  return "CUSTOM";
}
